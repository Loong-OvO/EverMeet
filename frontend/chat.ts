import {create} from 'zustand';
import {chatReducer,openTimeline,type Timeline,type ChatAction} from './chat-timeline';
import {displayName,listen,member,type Meeting,type Participant} from './room';

interface Contact {
    key:string;
    id:string;
    name:string;
    participant:Participant;
    available:boolean;
}
interface Chat {
    timeline?:Timeline;
    contacts:Contact[];
    open:boolean;
    peer:string|null;
    error:boolean;
    enabled:boolean;
    privateAllowed:boolean;
    publicAllowed:boolean;
}
const empty:Chat={contacts:[],open:false,peer:null,error:false,enabled:false,privateAllowed:true,publicAllowed:true};
export const useChat=create<Chat>(()=>empty);
const state=useChat.getState;
const update=useChat.setState;
const drafts=new Map<string|null,string>();
export const draft=(peer:string|null)=>drafts.get(peer)??'';
export function saveDraft(peer:string|null,text:string){
    if(!state().timeline||state().peer!==peer||text.length>8192)return;
    if(text)drafts.set(peer,text);else drafts.delete(peer);
}
let current:Meeting|undefined;
let detach=()=>{};
export function closeChat(){
    current=undefined;
    detach();
    detach=()=>{};
    drafts.clear();
    update({...empty,timeline:undefined});
}
export function clearChat(){
    const {timeline,peer}=state();
    if(!timeline?.session)return;
    const contacts=state().contacts.filter(c=>c.available||c.key===peer||drafts.has(c.key));
    update({contacts,timeline:chatReducer(timeline,{type:'clear',session:timeline.session}),error:false});
}
export function selectChat(peer:string|null){
    if(peer!==null&&!state().contacts.some(c=>c.key===peer))return;
    update({peer,open:true,error:false});
}
export function readChat(peer:string|null){
    const {timeline}=state();
    if(timeline?.session && state().open && state().peer===peer && timeline.entries.some(e=>e.peer===peer&&e.unread)){
        update({timeline:chatReducer(timeline,{type:'read',peer,session:timeline.session})});
    }
}
export function pauseChat(){
    update({enabled:false,open:false});
}
export function resumeChat(){
    update({enabled:!!current?.active()});
}
function recipient(meeting:Meeting,p:Participant){
    return member(meeting,p.getId())===p && ['moderator','participant'].includes(p.getRole());
}
export function chatAccess(publicAllowed:boolean,privateAllowed:boolean){
    update({publicAllowed,privateAllowed});
}
export function connectChat(meeting:Meeting){
    if(current===meeting)return;
    if(current)closeChat();
    const {room}=meeting;
    const self=room.myUserId();
    if(!self)return;
    current=meeting;
    update({timeline:openTimeline(self),enabled:meeting.active()});
    let serial=0;
    const active=new Map<string,Contact>();
    const announced=new WeakSet<Participant>();
    const timers=new Map<string,ReturnType<typeof setTimeout>>();
    const live=()=>current===meeting;
    function accept(event:ChatAction){
        const {timeline}=state();
        if(live()&&timeline?.session===event.session)update({timeline:chatReducer(timeline,event)});
    }
    function publish(){
        const {peer,contacts,timeline}=state();
        const saved=new Set(timeline?.entries.map(e=>e.peer));
        const past=contacts.filter(c=>active.get(c.id)?.key!==c.key && (peer===c.key||saved.has(c.key)||drafts.has(c.key)));
        update({contacts:[...active.values(),...past.map(c=>({...c,available:false}))]});
    }
    function sync(){
        if(!live())return;
        const peers=new Map<string,Contact>();
        for(const p of room.getParticipants()){
            const id=p.getId?.();
            if(!id||id===self||member(meeting,id)!==p)continue;
            const prior=active.get(id);
            const key=prior?.participant===p?prior.key:'#'+(++serial);
            peers.set(id,{id,key,participant:p,name:displayName(p.getDisplayName()),available:recipient(meeting,p)});
        }
        active.clear();
        for(const [id,c] of peers)active.set(id,c);
        publish();
    }
    function membership(id:string,joining:boolean,participant?:Participant){
        if(!live())return;
        const old=active.get(id);
        // Late leave events must not detach a new occupant using the same id.
        if(!joining && participant && old?.participant!==participant)return;
        if(joining && timers.has(id) && old && old.participant===room.getParticipantById(id))return;
        const pending=timers.has(id);
        clearTimeout(timers.get(id));
        timers.delete(id);
        if(joining)sync();
        else { active.delete(id); publish(); }
        const person=joining?active.get(id):old;
        const session=state().timeline?.session;
        if(!person||!session||meeting.auxiliary(id))return;
        const at=Date.now();
        if(!joining){
            if(pending)return;
            accept({session,type:'leave',sender:id,name:person.name,at});
            return;
        }
        // A share endpoint advertises its binding shortly after joining.
        timers.set(id,setTimeout(()=>{
            timers.delete(id);
            if(live() && !announced.has(person.participant) && member(meeting,id)===person.participant){
                announced.add(person.participant);
                accept({session,type:'join',sender:id,name:person.name,at});
            }
        },1200));
    }
    function receive(privateChat:boolean,sender:string,text:string,time:unknown,id:string,name:string,visitor:boolean){
        const timeline=state().timeline;
        if(!live()||!timeline?.session||visitor||typeof text!=='string')return;
        const contact=active.get(sender);
        if(sender!==self && (!contact||member(meeting,sender)!==contact.participant))return;
        const parsed=typeof time==='number'?time:typeof time==='string'?Date.parse(time):NaN;
        const at=Number.isSafeInteger(parsed)&&parsed>0&&parsed<=Date.now()?parsed:Date.now();
        const info={session:timeline.session,type:'message' as const,sender,text,at,id,
            name:contact?.name||displayName(name),history:!!time};
        if(!privateChat)return accept({...info,kind:'public'});
        const peer=sender===self ? id && timeline.entries.find(e=>e.kind==='private'&&e.sender===self&&e.id===id)?.peer : contact?.key;
        if(peer)accept({...info,sender:sender===self?self:peer,kind:'private',peer});
    }
    sync();
    const unbind=listen(meeting,{
        USER_JOINED:id=>membership(id,true),USER_LEFT:(id,p)=>membership(id,false,p),
        DISPLAY_NAME_CHANGED:sync,USER_ROLE_CHANGED:sync,PARTICIPANT_PROPERTY_CHANGED:sync,
        MESSAGE_RECEIVED:(sender,text,time,name,visitor,id)=>receive(false,sender,text,time,id,name,visitor),
        PRIVATE_MESSAGE_RECEIVED:(sender,text,time,id,name,visitor)=>receive(true,sender,text,time,id,name,visitor),
        CONFERENCE_ERROR:code=>{if(live()&&code===meeting.chatError)update({error:true});}
    });
    detach=()=>{
        unbind();
        for(const timer of timers.values())clearTimeout(timer);
        timers.clear();
    };
}
export function sendChat(peer:string|null,text:string){
    const {timeline,contacts,enabled,privateAllowed,publicAllowed}=state();
    const meeting=current;
    if(!meeting||!enabled||!timeline?.session||peer!==state().peer||!text.trim()||text.length>8192)return false;
    const {room}=meeting;
    const contact=contacts.find(c=>c.key===peer);
    if((peer===null&&!publicAllowed)||!meeting.active()||!room.isJoined()||room.myUserId()!==timeline.self||
        !['participant','moderator'].includes(room.getRole())||
        (peer!==null&&(!privateAllowed||!contact?.available||!recipient(meeting,contact.participant)))){
        update({error:true});
        return false;
    }
    const id=crypto.randomUUID();
    const channel=peer===null?{kind:'public' as const}:{kind:'private' as const,peer};
    const attempt=chatReducer(timeline,{...channel,type:'attempt',text,id,session:timeline.session,at:Date.now()});
    update({timeline:attempt,error:false});
    try{
        if(peer===null)room.sendTextMessage(text,'body',undefined,id);
        else room.sendPrivateTextMessage(contact!.id,text,'body',false,undefined,id);
    }catch{
        const latest=state().timeline;
        if(latest?.session===timeline.session)update({timeline:chatReducer(latest,{type:'fail',peer,id,session:timeline.session}),error:true});
        return false;
    }
    drafts.delete(peer);
    return true;
}
