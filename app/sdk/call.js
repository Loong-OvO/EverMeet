'use strict';

const $ = id => document.getElementById(id);
const local = new Map(), remote = new Map(), tiles = new Map();
const busy = new Set();
let media, setup, connection, conference, joined = false, closed = false, startedAt;
let waiting = false, retry, watchdog, hostMode = false;
let staged = false, attempting = false, resultTimer;
const preferences = {};
const wording=(zh,en)=>document.documentElement.lang==='en'?en:zh;
const phaseLabel=room=>room.isModerator()?wording('主持人','Host'):wording('已入会','Joined');
function eligible() {
    if (closed || staged || interrupted) return false;
    if (waiting) return true;
    if (!joined) return false;
    const knownMember = member => !member.isModerator() && ['participant','visitor'].includes(member.getRole?.());
    return knownMember(conference) && conference.getParticipants().every(p=>p.isHidden?.() || knownMember(p));
}
function refreshLogin() {
    const offer = eligible();
    $('tryHost').hidden = !joined || !offer;
    for (const id of ['tryHost','waitLogin']) {
        $(id).disabled = attempting || !offer || !!busy.size || !!media?.active;
        $(id).textContent = attempting ? wording('正在登录','Signing in') : wording('尝试主持人登录','Try host sign-in');
    }
    if (attempting && !offer) client.state('withdraw');
    if (joined) for (const kind of ['audio','video']) render(kind);
}
function loginResult(text) {
    clearTimeout(resultTimer);
    $('loginResult').textContent = text;
    $('loginResult').hidden = !text;
    if (text) resultTimer = setTimeout(()=>loginResult(''),8000);
}
$('waitLogin').onclick = $('tryHost').onclick = ()=>{
    if (media?.active || attempting || busy.size || !eligible()) return;
    attempting = true;
    loginResult('');
    clearTimeout(retry);
    clearTimeout(watchdog);
    retry = undefined;
    refreshLogin();
    const devices = {...preferences};
    for (const key of ['audioinput','videoinput','audiooutput']) {
        const input = $(key);
        if (input.value) devices[key] = input.selectedOptions[0].text;
        input.disabled = true;
    }
    client.attempt(devices);
};
client.handoff(async (action,code)=>{
    if (closed) return;
    if (action==='retryRequired' || action==='retryFailed') {
        if (!interrupted) return;
        if (action==='retryFailed' && ['CONNECT','LOST','CONNECT_TIMEOUT','JOIN_TIMEOUT'].includes(code)
            && attemptsMade<2 && !hostMode) {
            return scheduleRecovery(4000);
        }
        $('retryCall').disabled = false;
        $('retryCall').textContent = hostMode?wording('重新登录','Sign in again'):wording('重试连接','Retry');
        $('phase').textContent=wording('等待连接','Waiting for connection');
        return;
    }
    if (action === 'retire') return finish('left',true);
    if (action === 'activate') {
        // Refresh device labels under the now-active capture policy before
        // attaching any remote playback to the selected output.
        await devices();
        if (closed) return;
        staged = false;
        window.meetingUI.ready(); media = mediaControls(setup); media.ready(); window.meetingUI.connectRoom(interaction,code);
        for (const participant of conference.getParticipants()) {
            for (const track of participant.getTracks()) addRemote(track);
        }
        if (hostMode && !conference.isModerator()) loginResult(wording('已重新入会，主持人权限由会议服务决定','Rejoined. The server assigns the host role.'));
    } else if (action === 'result') {
        attempting = false;
        if (code) loginResult(wording('登录未完成，可重试  ','Sign-in incomplete. Retry  ')+code);
        if (waiting) {
            if (watchdog) watchdog = setTimeout(()=>finish('JOIN_TIMEOUT'),45000);
            else waitForHost();
        }
    }
    for (const id of ['audioinput','videoinput','audiooutput']) $(id).disabled = false;
    refreshLogin();
});
const sdk = window.JitsiMeetJS;
function exceptionEvent(code,err){
    const [name,frame]=exception(err);
    client.trace('renderer',code,name,'error',frame);
}
window.addEventListener('error',e=>exceptionEvent('JS_ERROR',e.error));
window.addEventListener('unhandledrejection',e=>exceptionEvent('UNHANDLED',e.reason));
// Remove the SDK's raw console transport before enabling verbose logging.
// Never serialize logger parameters or forward room-provided text to IPC.
let debugging=false;
const sink={};
for(const level of ['info','debug','trace','warn','log','error']){
    sink[level]=(...args)=>{
        if(!debugging)return;
        const message=args.find(value=>literal(value));
        if(message||level==='error'||level==='warn')client.trace('engine','LOG',message||'[redacted]',
            level==='trace'?'debug':level==='log'?'info':level);
    };
}
sdk.removeGlobalLogTransport(console);
sdk.addGlobalLogTransport(sink);
client.debug(enabled=>{
    debugging=enabled;
    sdk.setLogLevel(enabled?sdk.logLevels.DEBUG:sdk.logLevels.ERROR);
});

let notices, watchConference, stopWatching, interrupted, problemSource;
let mediaEpoch = 0;
function report(message,source='other',permission=false) {
    if (closed) return;
    problemSource = source;
    $('deviceProblem').textContent = message;
    notices.emit(permission ? 'permission' : 'device',message);
    client.state(permission ? 'PERMISSION' : 'DEVICE');
}
function recovered(source) {
    if (source !== problemSource) return;
    problemSource = undefined;
    $('deviceProblem').textContent = '';
    notices.dismiss('media');
}
function tile(id,name) {
    if (!tiles.has(id)) {
        const el = document.createElement('section');
        const avatar = document.createElement('div'), label = document.createElement('span');
        avatar.className = 'avatar';
        label.className = 'name';
        if (id === null) el.id = 'self';
        const tools=document.createElement('div');
        tools.className='memberTools';
        el.append(avatar,tools,label);
        el.tabIndex=0;
        el.setAttribute('aria-keyshortcuts','Enter');
        el.onkeydown=event=>{
            if(event.target===el && event.key==='Enter' && !event.isComposing && !event.repeat
                && !event.altKey && !event.ctrlKey && !event.metaKey)window.meetingUI.focus(el);
        };
        el.ondblclick=event=>{
            if (!event.target.closest('button,input,.memberTools,.watchControls')) window.meetingUI.focus(el);
        };
        $('tiles').append(el);
        tiles.set(id,el);
    }
    const el = tiles.get(id);
    if (name || !el.lastChild.textContent) {
        el.querySelector('.name').textContent = name || '参会者';
        el.querySelector('.avatar').textContent = Array.from(name || '参')[0];
    }
    return el;
}
function mount(track,container) {
    const el = document.createElement(track.getType());
    if (track.isLocal() && track.getType() === 'video' && track.getVideoType() === 'camera') el.className = 'selfCamera';
    el.autoplay = true;
    el.playsInline = true;
    el.muted = track.getType() === 'video';
    container.insertBefore(el,container.lastChild);
    track.attach(el);
    return el;
}
function detach(track,el) {
    if (!el) return;
    try { track.detach(el); } catch { /* already removed */ }
    el.srcObject = null;
    el.remove();
}
async function output(el) {
    if (el.setSinkId && el.sinkId !== $('audiooutput').value) {
        try { await el.setSinkId($('audiooutput').value); recovered('output'); }
        catch { report('无法切换扬声器，请检查输出设备。','output'); }
    }
}
function addRemote(track) {
    if (closed || staged || detached || track.isLocal() || remote.has(track)) return;
    const id = track.getParticipantId();
    if (media?.own(id)) return;
    const container = tile(id,conference.getParticipantById(id)?.getDisplayName());
    const el = mount(track,container);
    remote.set(track,el);
    if (track.getType() === 'audio') output(el);
    else media?.watch(track.getSourceName?.(),el,track);
    const refresh = () => { el.hidden = track.isMuted(); media?.regroup(); };
    track.on(sdk.events.track.TRACK_MUTE_CHANGED,refresh);
    refresh();
    el.play().catch(()=>{ if (remote.has(track) && !el.hidden) report('播放失败，请检查设备后重新入会。'); });
}
function removeRemote(track) {
    media?.unwatch(remote.get(track));
    detach(track,remote.get(track));
    remote.delete(track);
    media?.regroup();
}
function render(kind) {
    media?.roster();
    const button = $(kind), mic = kind === 'audio', live = local.has(kind);
    button.disabled = (kind==='video' && media?.regular && !live) || !joined || Boolean(interrupted) || busy.has(kind) || (attempting && !live);
    $(kind+'input').disabled = attempting || busy.has(kind) || (kind==='video' && !!media?.regular);
    button.setAttribute('aria-pressed',String(live));
    button.title = button.ariaLabel = wording((live ? '关闭' : '开启')+(mic ? '麦克风' : '摄像头'),
        mic ? live?'Mute':'Unmute' : live?'Stop camera':'Start camera');
    button.firstChild.src = '/assets/jitsi/'+(mic ? live ? 'mic' : 'mic-slash' : live ? 'video' : 'video-off')+'.svg';
}
async function devices() {
    try {
        const all = await navigator.mediaDevices.enumerateDevices();
        for (const kind of ['audioinput','videoinput','audiooutput']) {
            const select = $(kind), old = select.value;
            const list = all.filter(d=>d.kind === kind && d.deviceId && d.deviceId !== 'default');
            select.replaceChildren(new Option('系统默认',''),...list.map((d,i)=>new Option(d.label || '设备 '+(i+1),d.deviceId)));
            if (list.some(d=>d.deviceId === old)) select.value = old;
            else if (preferences[kind]) {
                const known = list.filter(d=>d.label === preferences[kind]);
                if (known.length === 1) select.value = known[0].deviceId;
            }
        }
        recovered('list');
    } catch { report('无法读取设备，请检查系统授权后重试。','list'); }
}
function discard(track) {
    try { track.getTrack()?.stop(); } catch { /* stopped */ }
    return track.dispose().catch(()=>{});
}
async function stop(kind) {
    const item = local.get(kind);
    if (!item) return;
    local.delete(kind);
    if (!closed) client.state(kind === 'audio' ? 'MIC_OFF' : 'CAM_OFF');
    detach(item.track,item.el);
    render(kind);
    item.source.stop();
    item.graph?.close();
    await discard(item.track);
}
async function toggle(kind,replace=false) {
    if (kind==='video' && media?.regular && (!local.has(kind) || replace)) return;
    if (!joined || staged || interrupted || closed || busy.has(kind) || (attempting && !local.has(kind))) return;
    const epoch = mediaEpoch;
    const stale = ()=>closed || mediaEpoch !== epoch;
    busy.add(kind);
    refreshLogin();
    render(kind);
    let track, graph, source;
    try {
        if (local.has(kind)) {
            await stop(kind);
            if (!replace || stale()) return;
        }
        const selected = $(kind+'input').value;
        if (preferences[kind+'input'] && !selected) {
            delete preferences[kind+'input'];
            return report('未找到会前选择的设备，请重新选择或再次点击使用系统默认设备。',kind);
        }
        if (!await client.device(kind,true)) return;
        try {
            if (stale()) return;
            [track] = await sdk.createLocalTracks({ devices:[kind],
                [kind === 'audio' ? 'micDeviceId' : 'cameraDeviceId']:selected || undefined });
        } finally { await client.device(kind,false); }
        if (stale()) return;
        source = track.getTrack();
        if (selected && source.getSettings().deviceId !== selected) throw Error('device changed');
        if (kind==='audio') {
            graph = media.microphone(source);
            await graph.context.resume();
            if (stale()) return;
            const [processed] = sdk.createLocalTracksFromMediaStreams([{stream:graph.stream,mediaType:'audio'}]);
            graph.original = track;
            track = processed;
        }
        await conference.addTrack(track);
        if (stale()) return;
        if (source.readyState !== 'live') throw Error('device stopped');
        const item = {track,source,graph,el:kind === 'video' ? mount(track,tiles.get(null)) : null};
        local.set(kind,item);
        recovered(kind);
        client.state(kind === 'audio' ? 'MIC_ON' : 'CAM_ON');
        const lost = () => {
            if (local.get(kind) !== item || closed) return;
            stop(kind);
            report('设备已断开，请检查系统授权后重试。',kind);
        };
        source.addEventListener('ended',lost,{once:true});
        track.on(sdk.events.track.LOCAL_TRACK_STOPPED,lost);
        track.on(sdk.events.track.TRACK_MUTE_CHANGED,()=>{
            if (local.get(kind) === item && item.track.isMuted()) {
                stop(kind);
            }
        });
        track = undefined;
        await devices();
    } catch (error) {
        if (stale()) return;
        const denied = ['NotAllowedError','gum.permission_denied'].includes(error?.name);
        report((kind === 'audio' ? wording('麦克风','Microphone') : wording('摄像头','Camera'))+(denied ? wording('未获授权，请检查系统权限。',' access denied. Check system permissions.') : wording('不可用，请检查设备后重试。',' unavailable. Check the device and retry.')),kind,denied);
    } finally {
        if (track) { graph?.close(); await discard(track); }
        busy.delete(kind);
        refreshLogin();
        render(kind);
    }
}
function finish(state,retiring=false) {
    if (closed) return;
    closed = true;
    window.meetingUI.closeRoom();
    clearTimeout(backoff);
    media?.dispose();
    if (!retiring) client.state('leaving');
    else client.state('retired');
    clearTimeout(interrupted);
    if (!['left','cancel','LOST'].includes(state)) notices?.emit('error');
    stopWatching?.();
    notices?.dispose();
    joined = false;
    clearTimeout(retry);
    clearTimeout(watchdog);
    for (const kind of local.keys()) stop(kind);
    for (const track of remote.keys()) removeRemote(track);
    let sent = false;
    const notify = () => {
        if (sent) return;
        sent = true;
        client.state(state);
    };
    setTimeout(notify,700);
    Promise.resolve().then(()=>conference?.leave()).catch(()=>{}).then(()=>connection?.disconnect())
        .catch(()=>{}).finally(notify);
}
// One retry only after an explicit negative response. The SDK join promise
// remains pending on AUTHENTICATION_REQUIRED, so never poll an in-flight join.
function waitForHost() {
    if (closed || joined || retry) return;
    clearTimeout(watchdog);
    watchdog = undefined;
    if (!waiting) {
        waiting = true;
        client.state('wait');
        document.body.classList.add('waiting');
        $('phase').textContent = wording('等待中','Waiting');
        $('pending').hidden = false;
        $('cancelWait').focus();
    }
    refreshLogin();
    if (attempting) return;
    retry = setTimeout(()=>{
        retry = undefined;
        if (closed || joined || !waiting) return;
        watchdog = setTimeout(()=>finish('JOIN_TIMEOUT'),45000);
        try { conference.join(); } catch { finish('JOIN'); }
    },5000);
}
let detached = false, backoff, attemptsMade = 0;
function restore() {
    if (closed || !joined || detached || !interrupted || conference.isConnectionInterrupted?.()) return;
    clearTimeout(interrupted);
    interrupted = undefined;
    client.trace('ice','ACTIVE');
    $('recovery').hidden = true;
    document.body.classList.remove('interrupted');
    window.meetingUI.resumeRoom();
    client.state('RESTORED');
    notices.emit('online');
    refreshLogin();
    $('phase').textContent = phaseLabel(conference);
    for (const kind of ['audio','video']) render(kind);
}
function scheduleRecovery(ms) {
    clearTimeout(backoff);
    backoff = setTimeout(()=>retryCall(false),ms);
}
function retireTransport() {
    if (detached || closed || !interrupted) return;
    detached = true;
    window.meetingUI.closeRoom();
    client.trace('recovery','RETIRED');
    clearTimeout(interrupted);
    client.state('retiringTransport');
    stopWatching?.();
    for (const track of remote.keys()) removeRemote(track);
    for (const node of document.querySelectorAll('audio,video')) {
        node.pause();
        node.srcObject=null;
    }
    Promise.resolve().then(()=>conference.leave()).catch(()=>{});
    Promise.resolve().then(()=>connection.disconnect()).catch(()=>{});
}
function retryCall(manual) {
    if (!interrupted || closed || (!manual && attemptsMade>=2)) return;
    clearTimeout(backoff);
    if ($('retryCall').disabled) return;
    retireTransport();
    attemptsMade++;
    client.trace('recovery',manual?'MANUAL':'AUTO');
    $('retryCall').disabled=true;
    $('phase').textContent=hostMode?wording('正在登录','Signing in'):wording('重新连接中','Reconnecting');
    client.state(manual?'manualRetry':'rejoin');
}
$('retryCall').onclick = ()=>retryCall(true);
$('leaveCall').onclick = ()=>finish('left');
function disconnect(hard=false) {
    if (closed || detached) return;
    if (!joined || staged) return finish(joined ? 'LOST':'CONNECT');
    if (!interrupted) {
        client.trace('ice',hard?'TERMINAL':'INTERRUPTED');
        media?.stop('连接中断，共享已停止。','network interrupted');
        window.meetingUI.pauseRoom();
        client.state('NETWORK');
        interrupted = setTimeout(()=>retryCall(false),20000);
        mediaEpoch++;
        refreshLogin();
        document.body.classList.add('interrupted');
        $('phase').textContent = wording('等待连接','Waiting for connection');
        $('recovery').hidden = false;
        $('tryHost').hidden = true;
        $('retryCall').textContent=hostMode?wording('重新登录','Sign in again'):wording('重试连接','Retry');
        notices.emit('offline');
        for (const kind of ['audio','video']) {
            stop(kind);
            render(kind);
        }
        for (const id of ['shareButton','settings','mixButton']) $(id).disabled = true;
        document.querySelectorAll('dialog[open]').forEach(el=>el.close());
    }
    if (hard && !detached) {
        retireTransport();
        if (!hostMode) scheduleRecovery(1500);
        else $('retryCall').disabled = false;
    }
}
function conferenceError(reason) {
    if (closed || detached) return;
    client.trace('conference','FAILED');
    if (typeof reason !== 'string') return finish(joined ? 'LOST' : 'JOIN');
    const errors = sdk.errors.conference;
    switch (reason) {
    case errors.AUTHENTICATION_REQUIRED:
        if (!hostMode && !joined) return waitForHost();
        return finish(joined ? 'DENIED' : 'FOCUS_AUTH');
    case errors.MEMBERS_ONLY_ERROR: return finish(joined?'DENIED':'LOBBY');
    case errors.PASSWORD_REQUIRED: return finish('PASSWORD');
    case errors.CONFERENCE_ACCESS_DENIED:
    case errors.NOT_ALLOWED_ERROR: return finish('DENIED');
    case errors.CONFERENCE_MAX_USERS: return finish('FULL');
    case errors.CONFERENCE_TIME_LIMIT:
    case errors.CONFERENCE_DESTROYED: return finish('ENDED');
    case errors.CONNECTION_ERROR: return joined ? disconnect(true) : finish('JOIN');
    case errors.FOCUS_DISCONNECTED:
    case errors.FOCUS_LEFT: return joined ? disconnect(true) : finish('FOCUS');
    case errors.VIDEOBRIDGE_NOT_AVAILABLE:
    case errors.ICE_FAILED:
    case errors.OFFER_ANSWER_FAILED: return joined ? disconnect(true) : finish('MEDIA');
    default: return finish(joined ? 'LOST' : 'JOIN');
    }
}
function connectionError(reason) {
    if (closed || detached) return;
    if (reason === sdk.errors.connection.PASSWORD_REQUIRED) return finish('AUTH');
    if (reason === sdk.errors.connection.CONFERENCE_REQUEST_FAILED) return finish('FOCUS');
    if (joined) return disconnect(true);
    finish('CONNECT');
}
let interaction;
function prepareInteraction(room,ev){
    let permissions={};
    let rules=room.getMetadataHandler()?.getMetadata()?.permissions || {};
    const active=()=>joined && !closed && !staged && !detached && !interrupted;
    const allowed=(restricted,key)=>permissions[key]===true || permissions[key]==='true'
        || (!restricted && permissions[key]===undefined);
    function access(){
        if(!closed && !detached)window.meetingUI.chatAccess(
            allowed(rules.groupChatRestricted,'send-groupchat'),
            allowed(rules.privateChatRestricted,'send-private-message'));
    }
    room.on(ev.PERMISSIONS_RECEIVED,value=>{ permissions=value || {}; access(); });
    room.on(ev.METADATA_UPDATED,value=>{ if(value?.permissions){ rules=value.permissions; access(); } });
    access();
    return {room,events:ev,active,chatError:sdk.errors.conference.CHAT_ERROR,box:id=>tiles.get(id),auxiliary:id=>!!media?.auxiliary(id)};
}
function enter(room) {
    if (closed) return;
    conference = room;
    const ev = sdk.events.conference;
    interaction=prepareInteraction(room,ev);
    if(ev.CONFERENCE_CREATED_TIMESTAMP)room.on(ev.CONFERENCE_CREATED_TIMESTAMP,value=>{
        const stamp=typeof value==='string' && /^\d{13}$/.test(value)?Number(value):value;
        if(room===conference && Number.isSafeInteger(stamp) && stamp>=1e12 && stamp<=Date.now())startedAt??=stamp;
    });
    stopWatching = watchConference(room,ev,notices);
    room.on(ev.CONFERENCE_FAILED,conferenceError);
    room.on(ev.KICKED,()=>{ if (!detached) finish('KICKED'); });
    if (ev.ICE_CONNECTION_STATE_CHANGED) room.on(ev.ICE_CONNECTION_STATE_CHANGED,state=>{
        if (closed || detached) return;
        const phase = new Map([['connected','ACTIVE'],['disconnected','DISCONNECTED'],['failed','ICE_FAIL']]).get(state);
        if (phase) client.trace('ice',phase);
    });
    room.on(ev.CONNECTION_INTERRUPTED,()=>disconnect());
    room.on(ev.CONNECTION_RESTORED,()=>{
        restore();
        if (!interrupted && joined && !closed && !staged) {
            for (const id of ['shareButton','settings','mixButton']) $(id).disabled=false;
        }
    });
    room.on(ev.CONFERENCE_LEFT,()=>{
        if (closed || detached) return;
        client.trace('conference','LEFT');
        if (joined && (interrupted || connection.xmpp?.connection?.connected===false)) return disconnect(true);
        if (joined) {
            // A transport teardown may also emit LEFT in the same event turn.
            setTimeout(()=>{
                if (!closed && !detached && !interrupted) finish('ENDED');
            },350);
        } else finish('ENDED');
    });
    room.on(ev.TRACK_ADDED,addRemote);
    room.on(ev.TRACK_REMOVED,removeRemote);
    room.on(ev.USER_JOINED,(id,p)=>{ if (!p.isHidden?.()) tile(id,p.getDisplayName()); });
    room.on(ev.DISPLAY_NAME_CHANGED,(id,name)=>{ if (tiles.has(id)) tile(id,name); });
    room.on(ev.USER_LEFT,id=>{
        for (const track of remote.keys()) if (track.getParticipantId() === id) removeRemote(track);
        tiles.get(id)?.remove();
        tiles.delete(id);
    });
    const role = () => { if (joined && !interrupted) $('phase').textContent = phaseLabel(room); };
    room.on(ev.USER_ROLE_CHANGED,()=>media?.roster());
    for (const event of [ev.USER_JOINED,ev.USER_LEFT,ev.USER_ROLE_CHANGED]) {
        room.on(event,()=>{ role(); refreshLogin(); });
    }
    room.on(ev.CONFERENCE_JOINED,()=>{
        if (closed || joined || detached) return;
        const wasWaiting = waiting;
        waiting = false;
        if (wasWaiting && attempting) client.state('withdraw');
        clearTimeout(retry);
        clearTimeout(watchdog);
        document.body.classList.remove('waiting');
        $('pending').hidden = true;
        joined = true;
        document.body.classList.add('joined');
        reveal();
        client.state('joined');
        if (!staged) { window.meetingUI.ready(); media = mediaControls(setup); media.ready(); window.meetingUI.connectRoom(interaction); }
        role();
        refreshLogin();
        for (const kind of ['audio','video']) render(kind);
        $('settings').disabled = false;
        if (wasWaiting) $('audio').focus();
        if (!staged) devices();
    });
}
for (const kind of ['audio','video']) {
    render(kind);
    $(kind+'input').onchange = ()=>{
        delete preferences[kind+'input'];
        if (local.has(kind)) toggle(kind,true);
    };
}
$('audiooutput').onchange = ()=>{
    delete preferences.audiooutput;
    for (const [track,el] of remote) if (track.getType() === 'audio') output(el);
};
navigator.mediaDevices.ondevicechange = devices;
$('refresh').onclick = devices;

$('openDiagnostics').onclick = ()=>client.state('diagnostics');

const bar = document.querySelector('nav');
let idle;
function reveal() {
    clearTimeout(idle);
    bar.classList.remove('idle');
    idle = setTimeout(()=>{
        if (joined && !document.querySelector('dialog[open]') && !bar.matches(':hover,:has(:focus-visible)')) bar.classList.add('idle');
    },3300);
}
for (const id of ['settings','mixButton','shareButton']) $(id).disabled=true;
window.controls = {
    refreshLabels(){
        if (!joined || closed || staged || interrupted) return;
        $('phase').textContent=phaseLabel(conference);
        refreshLogin();
    },
    pinNotice:(name,on)=>notices?.pin(name,on),
    gain:(shared,value)=>media?.gain(shared,value),
    summary:()=>({
        room:setup.name,link:setup.origin+'/'+encodeURIComponent(setup.name),name:setup.nickname,
        role:conference.getRole()==='moderator'?true:['participant','visitor'].includes(conference.getRole())?false:undefined,
        connected:joined&&!interrupted&&!closed&&!detached&&!staged,start:startedAt,
        p2p:conference.isP2PActive?.(),share:media?.summary()
    }),
    connection:()=>joined&&!interrupted&&!closed&&!staged?conference.getActivePeerConnection()?.peerconnection:undefined,
    source:identifier=>{
        for (const [track,element] of remote) {
            if (element.srcObject?.getTracks().some(t=>t.id===identifier)) {
                return {box:element.closest('section'),desktop:track.getVideoType?.()==='desktop'};
            }
        }
    },
    audio:()=>toggle('audio'),video:()=>toggle('video'),
    settings:()=>{ devices(); $('devices').showModal(); },
    fullscreen:()=>client.state('fullscreen'),
    exit:()=>finish(joined?'left':'cancel'),
    rename:value=>{
        if (!joined||closed||staged||interrupted) return;
        conference.setDisplayName(value);
        setup.nickname=value;
        tile(null,value+'（我）');
        media?.roster();
    },
    mixButton:()=>media?.mixOpen(),shareButton:()=>media?.openShare(),
    begin:()=>media?.begin(),stop:()=>media?.stop()
};
document.addEventListener('pointermove',reveal);
bar.addEventListener('focusin',reveal);

$('cancelWait').onclick = ()=>finish('cancel');
window.onkeydown = event=>{
    if (event.repeat||event.isComposing||event.altKey||event.ctrlKey||event.metaKey) return;
    reveal();
    if (event.key === 'Escape' && !joined) finish('cancel');
    if (event.key === 'F6' && !$('devices').open) {
        event.preventDefault();
        (joined ? $('audio') : waiting ? $('cancelWait') : $('exit')).focus();
    }
    if (event.key === 'F11') { event.preventDefault(); client.state('fullscreen'); }
};
async function start() {
    const config = setup = await client.start();
    installDisplay();
    const module = await import('./notify/notices.js');
    if (closed) return;
    notices = module.mountNotices(kind=>{if(window.meetingUI.prefs().notify)client.notice(kind);});
    watchConference = module.watchConference;
    staged = config.staged;
    Object.assign(preferences,config.devices);
    $('room').textContent = config.name;
    $('room').title = config.origin;
    tile(null,config.nickname+'（我）');
    // This SDK release has no SILENT level. Remove its console transport so
    // protocol errors cannot leak raw stanzas or connection metadata.
    sdk.removeGlobalLogTransport(console);
    sdk.setLogLevel(debugging?sdk.logLevels.DEBUG:sdk.logLevels.ERROR);
    await sdk.init({disableAEC:false,disableNS:false,disableAudioLevels:false,enableAnalyticsLogging:false});
    if (!sdk.isWebRtcSupported()) return finish('SDK');
    const name = encodeURIComponent(config.name.toLowerCase()).toLowerCase();
    hostMode = Boolean(config.reference);
    client.state('connect');
    connection = new sdk.JitsiConnection(null,config.reference,{ hosts:config.hosts,
        serviceUrl:location.origin+'/http-bind', enableWebsocketResume:false });
    const ev = sdk.events.connection;
    $('example').hidden = !config.simulation;
    connection.addEventListener(ev.CONNECTION_ESTABLISHED,()=>{
        try {
            if (closed || conference) return;
            client.state('room');
            const room = connection.initJitsiConference(name,{
                p2p:{enabled:true,stunServers:[]},openBridgeChannel:true,
                // Prefer stereo playback in SDP. Microphone capture keeps
                // speech processing and a single-channel send graph.
                audioQuality:{stereo:true}
            });
            enter(room);
            room.setDisplayName(config.nickname);
            room.join();
        } catch { finish('JOIN'); }
    });
    connection.addEventListener(ev.CONNECTION_FAILED,connectionError);
    connection.addEventListener(ev.CONNECTION_DISCONNECTED,()=>{
        if (closed || detached) return;
        client.trace('xmpp','DISCONNECTED');
        if (joined) disconnect(true);
        else finish('CONNECT');
    });
    connection.addEventListener(ev.CONNECTION_TOKEN_EXPIRED,()=>finish('EXPIRED'));
    try { connection.connect(); } catch { finish('CONNECT'); }
}
start().catch(()=>finish('SDK'));
