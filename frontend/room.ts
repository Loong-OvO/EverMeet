// Renderer-only subset of the pinned SDK. Never pass a participant or room over IPC.
export interface Participant {
    getId():string;
    getDisplayName():string;
    getRole():string;
    isHidden():boolean;
    isModerator():boolean;
    getProperty(key:string):unknown;
    getConnectionJid():string|undefined;
    isAudioMuted():boolean;
}
export interface Room {
    myUserId():string;
    isJoined():boolean;
    getRole():string;
    isModerator():boolean;
    getParticipants():Participant[];
    getParticipantById(id:string):Participant|undefined;
    on(event:string,fn:Listener):void;
    off(event:string,fn:Listener):void;
    muteParticipant(id:string,type:'audio'):void;
    kickParticipant(id:string):void;
    grantOwner(id:string):void;
    isLobbySupported():boolean;
    isMembersOnly():boolean;
    enableLobby():Promise<void>;
    disableLobby():void;
    lobbyApproveAccess(id:string):void;
    lobbyDenyAccess(id:string):void;
    sendTextMessage(text:string,body:'body',reply:undefined,id:string):void;
    sendPrivateTextMessage(peer:string,text:string,body:'body',visitor:false,reply:undefined,id:string):void;
}
type Listener=(...args:any[])=>void;
export interface Meeting {
    room:Room;
    events:Record<string,string>;
    chatError:string;
    active():boolean;
    auxiliary(id:string):boolean;
    box(id:string):HTMLElement|undefined;
}
export function member(meeting:Meeting,id:string){
    if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(id)||meeting.auxiliary(id))return;
    const p=meeting.room.getParticipantById(id);
    if(!p||p.getId()!==id||p.isHidden()||String(p.getProperty('plusShare')??'').startsWith('1:guest:'))return;
    return p;
}
export function listen({room,events}:Meeting,handlers:Record<string,Listener>){
    const subscriptions=Object.entries(handlers).filter(([key])=>events[key]);
    for(const [key,fn] of subscriptions)room.on(events[key],fn);
    return ()=>{for(const [key,fn] of subscriptions)room.off(events[key],fn);};
}
export function displayName(value:unknown){
    return typeof value==='string'?value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,80).trim():'';
}
