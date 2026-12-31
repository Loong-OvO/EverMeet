import {create} from 'zustand';
import {displayName,listen,member,type Meeting,type Participant} from './room';

type MemberAction='mute'|'remove'|'grant';
type LobbyAction='enable'|'disable';
type DoorAction='allow'|'deny';
type Request={kind:MemberAction;target:Participant;label:string}
    |{kind:LobbyAction;label:string}
    |{kind:DoorAction;guest:Guest;label:string};
interface Guest {id:string;name:string;serial:number}
interface State {
    moderator:boolean;
    lobby:boolean;
    enabled:boolean;
    waiting:Guest[];
    members:Map<HTMLElement,Participant>;
    confirm?:Request;
    pending?:Request;
    status?:'failed'|'timeout'|'changed'|'cancelled';
}
const initial:State={moderator:false,lobby:false,enabled:false,waiting:[],members:new Map(),
    confirm:undefined,pending:undefined,status:undefined};
export const useHost=create<State>(()=>initial);
const state=useHost.getState;
const set=useHost.setState;
let active:Meeting|undefined;
let unbind=()=>{};
let deadline:ReturnType<typeof setTimeout>|undefined;

function authorized(meeting:Meeting){
    return meeting.active() && meeting.room.isJoined() && meeting.room.isModerator();
}
export function available(p:Participant,kind:MemberAction){
    if(kind==='grant')return !p.isModerator() && !!p.getConnectionJid();
    if(kind==='mute')return !p.isAudioMuted();
    return true;
}
function valid(meeting:Meeting,request:Request){
    if(!authorized(meeting))return false;
    const {room}=meeting;
    if('target' in request){
        const p=request.target;
        return p.getId()!==room.myUserId() && member(meeting,p.getId())===p
            && state().members.get(meeting.box(p.getId())!)===p && available(p,request.kind);
    }
    if(!room.isLobbySupported())return false;
    if('guest' in request)return room.isMembersOnly() && state().waiting.includes(request.guest);
    return room.isMembersOnly()===(request.kind==='disable');
}
function settle(status:State['status']){
    clearTimeout(deadline);
    set({pending:undefined,confirm:undefined,status});
}
export function ask(request:Request){
    if(active && !state().pending && valid(active,request))set({confirm:request,status:undefined});
}
export function confirm(request:Request){
    if(!active || state().confirm!==request)return;
    if(!valid(active,request))return settle('cancelled');
    const {room}=active;
    set({pending:request,confirm:undefined});
    deadline=setTimeout(()=>{if(state().pending===request)settle('timeout');},10000);
    const reject=()=>{if(state().pending===request)settle('failed');};
    try{
        switch(request.kind){
        case 'mute':room.muteParticipant(request.target.getId(),'audio');break;
        case 'remove':room.kickParticipant(request.target.getId());break;
        case 'grant':room.grantOwner(request.target.getId());break;
        case 'allow':room.lobbyApproveAccess(request.guest.id);break;
        case 'deny':room.lobbyDenyAccess(request.guest.id);break;
        case 'enable':void room.enableLobby().catch(reject);break;
        case 'disable':room.disableLobby();break;
        }
    }catch{reject();}
}
export function closeHost(){
    active=undefined;
    clearTimeout(deadline);
    unbind();
    unbind=()=>{};
    set(initial);
}
export function bindHost(meeting:Meeting){
    closeHost();
    active=meeting;
    const {room}=meeting;
    let serial=0;
    function refresh(){
        if(active!==meeting)return;
        if(!authorized(meeting)){
            clearTimeout(deadline);
            set(initial);
            return;
        }
        const members=new Map<HTMLElement,Participant>();
        for(const p of room.getParticipants()){
            const id=p.getId?.();
            if(!id||id===room.myUserId()||member(meeting,id)!==p)continue;
            const box=meeting.box(id);
            if(box)members.set(box,p);
        }
        const lobby=room.isLobbySupported();
        const enabled=lobby&&room.isMembersOnly();
        const {waiting,confirm,pending}=state();
        set({moderator:true,lobby,enabled,members,waiting:enabled?waiting:[]});
        if(confirm&&!valid(meeting,confirm))settle('cancelled');
        if(pending&&!valid(meeting,pending))settle('changed');
    }
    function door(id:string,name:unknown,add:boolean){
        if(active!==meeting||!authorized(meeting)||!room.isLobbySupported()||!room.isMembersOnly()
            ||typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(id))return;
        const others=state().waiting.filter(p=>p.id!==id);
        if(add)others.push({id,name:displayName(name),serial:++serial});
        set({waiting:others});
        refresh();
    }
    const panel=document.getElementById('mixer');
    panel?.addEventListener('toggle',refresh);
    const unsubscribe=listen(meeting,{
        USER_ROLE_CHANGED:refresh,USER_JOINED:refresh,USER_LEFT:refresh,
        PARTICIPANT_PROPERTY_CHANGED:refresh,TRACK_MUTE_CHANGED:refresh,
        TRACK_ADDED:refresh,TRACK_REMOVED:refresh,
        MEMBERS_ONLY_CHANGED:()=>{
            if(active!==meeting)return;
            if(state().enabled!==room.isMembersOnly())set({status:undefined});
            refresh();
        },
        DISPLAY_NAME_CHANGED:()=>{if(state().confirm)settle('cancelled');refresh();},
        LOBBY_USER_JOINED:(id,name)=>door(id,name,true),
        LOBBY_USER_UPDATED:(id,info)=>{
            if(typeof info?.name==='string'&&state().waiting.some(p=>p.id===id))door(id,info.name,true);
        },
        LOBBY_USER_LEFT:id=>door(id,'',false)
    });
    unbind=()=>{unsubscribe();panel?.removeEventListener('toggle',refresh);};
    refresh();
}
