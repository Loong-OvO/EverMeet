// Keep this state in the meeting renderer only. Names and text are untrusted display data.
type Channel = {kind:'public'; peer?:never} | {kind:'private'; peer:string};
type Message = Channel & {text:string};
type Input =
    | (Message & {type:'attempt'; id:string; at:number})
    | (Message & {type:'message'; sender:string; name?:string; id?:string; at:number; history?:boolean})
    | {type:'join'|'leave'; sender:string; name?:string; at:number; id?:string}
    | {type:'fail'; peer:string|null; id:string}
    | {type:'read'; peer:string|null}
    | {type:'clear'}
    | {type:'exit'};

export type ChatAction = Input & {session:symbol};

export interface ChatEntry {
    readonly key:number;
    readonly kind:'public'|'private'|'join'|'leave';
    readonly peer:string|null;
    readonly sender:string;
    readonly name?:string;
    readonly id?:string;
    readonly at:number;
    readonly text?:string;
    readonly unread:boolean;
    // A room echo does not establish delivery to another participant.
    readonly status?:'unconfirmed'|'echoed'|'failed';
}

export interface Timeline {
    readonly session:symbol|null;
    readonly self:string;
    readonly entries:readonly ChatEntry[];
    readonly nextKey:number;
}

function validId(id:unknown):id is string {
    return typeof id==='string' && id.length>0 && id.length<=256
        && id.trim()===id && !/[\x00-\x1f\x7f]/.test(id);
}

export function openTimeline(self:string) {
    if (!validId(self)) throw new Error('Invalid local participant ID');
    return {session:Symbol(),self,entries:[] as readonly ChatEntry[],nextKey:1};
}

// null selects public messages and membership events. Never infer a peer from a nickname.
export function conversation(state:Timeline,peer:string|null) {
    return state.entries.filter(item=>item.peer===peer);
}

export function chatReducer(state:Timeline,event:ChatAction):Timeline {
    if (!state.session || state.session!==event.session) return state;
    const {self,entries,nextKey} = state;
    if (event.type==='exit') return {session:null,self:'',entries:[],nextKey:1};
    // Rotate the token on clear so queued callbacks cannot repopulate the timeline.
    if (event.type==='clear') return openTimeline(self);
    if (event.type==='read') {
        return {...state,entries:entries.map(item=>item.peer===event.peer && item.unread
            ? {...item,unread:false} : item)};
    }
    if (event.type==='fail') {
        if (!validId(event.id)) return state;
        return {...state,entries:entries.map(item=>item.sender===self && item.id===event.id
            && item.peer===event.peer && item.status==='unconfirmed' ? {...item,status:'failed'} : item)};
    }

    const {id,at} = event;
    const sender = event.type==='attempt' ? self : event.sender;
    if (!validId(sender) || !Number.isSafeInteger(at) || at<0) return state;
    if (id!==undefined && id!=='' && !validId(id)) return state;
    const name = event.type!=='attempt' && typeof event.name==='string' ? event.name.slice(0,120) : undefined;
    const item = {key:nextKey,sender,name,at,id:id || undefined};
    let entry:ChatEntry;
    if (event.type==='attempt' || event.type==='message') {
        if (event.type==='attempt' && !validId(id)) return state;
        if (typeof event.text!=='string' || !event.text.length || event.text.length>8192) return state;
        if (event.kind==='private') {
            if (!validId(event.peer) || event.peer===self || (sender!==self && sender!==event.peer)) return state;
        } else if (event.kind!=='public' || event.peer!==undefined) return state;
        entry = {...item,kind:event.kind,peer:event.peer ?? null,text:event.text,
            unread:event.type==='message' && sender!==self && !event.history,
            status:sender===self ? (event.type==='attempt'?'unconfirmed':'echoed') : undefined};
    } else if (event.type==='join' || event.type==='leave') {
        entry = {...item,kind:event.type,peer:null,unread:false};
    } else return state;
    const previous = id && entries.find(row=>row.id===id && row.kind===entry.kind
        && row.sender===sender && row.peer===entry.peer);
    if (previous) {
        if (entry.status!=='echoed' || previous.status==='echoed') return state;
        entry = {...previous,status:'echoed',at};
    }
    // Keep arrival order for tied timestamps and bound the deduplication window too.
    const rows = previous ? entries.filter(row=>row!==previous) : [...entries];
    const index = rows.findIndex(row=>row.at>at || (row.at===at && row.key>entry.key));
    rows.splice(index<0 ? rows.length : index,0,entry);
    return {...state,entries:rows.slice(-500),nextKey:previous ? nextKey : nextKey+1};
}
