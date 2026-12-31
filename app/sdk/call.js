'use strict';

const $ = id => document.getElementById(id);
const local = new Map(), remote = new Map(), tiles = new Map();
const busy = new Set();
let connection, conference, joined = false, closed = false, clock;
const preferences = {};
const sdk = window.JitsiMeetJS;

function report(message = '') {
    $('notice').hidden = !message;
    $('notice').textContent = $('deviceProblem').textContent = message;
}
function tile(id,name) {
    if (!tiles.has(id)) {
        const el = document.createElement('section');
        const avatar = document.createElement('div'), label = document.createElement('span');
        avatar.className = 'avatar';
        label.className = 'name';
        if (id === null) el.id = 'self';
        el.append(avatar,label);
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
        try { await el.setSinkId($('audiooutput').value); }
        catch { report('无法切换扬声器，请检查输出设备。'); }
    }
}
function addRemote(track) {
    if (closed || track.isLocal() || remote.has(track)) return;
    const id = track.getParticipantId();
    const container = tile(id,conference.getParticipantById(id)?.getDisplayName());
    const el = mount(track,container);
    remote.set(track,el);
    if (track.getType() === 'audio') output(el);
    const refresh = () => { el.hidden = track.isMuted(); };
    track.on(sdk.events.track.TRACK_MUTE_CHANGED,refresh);
    refresh();
    el.play().catch(()=>{ if (remote.has(track) && !el.hidden) report('播放失败，请检查设备后重新入会。'); });
}
function removeRemote(track) {
    detach(track,remote.get(track));
    remote.delete(track);
}
function render(kind) {
    const button = $(kind), mic = kind === 'audio', live = local.has(kind);
    button.disabled = !joined || busy.has(kind);
    $(kind+'input').disabled = busy.has(kind);
    button.setAttribute('aria-pressed',String(live));
    button.title = button.ariaLabel = (live ? '关闭' : '开启')+(mic ? '麦克风' : '摄像头');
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
    } catch { report('无法读取设备，请检查系统授权后重试。'); }
}
function discard(track) {
    try { track.getTrack()?.stop(); } catch { /* stopped */ }
    return track.dispose().catch(()=>{});
}
async function stop(kind) {
    const item = local.get(kind);
    if (!item) return;
    local.delete(kind);
    detach(item.track,item.el);
    render(kind);
    await discard(item.track);
}
async function toggle(kind,replace=false) {
    if (!joined || closed || busy.has(kind)) return;
    busy.add(kind);
    render(kind);
    report();
    let track;
    try {
        if (local.has(kind)) {
            await stop(kind);
            if (!replace || closed) return;
        }
        const selected = $(kind+'input').value;
        if (preferences[kind+'input'] && !selected) {
            delete preferences[kind+'input'];
            return report('未找到会前选择的设备，请重新选择或再次点击使用系统默认设备。');
        }
        if (!await client.device(kind,true) || closed) return;
        try {
            [track] = await sdk.createLocalTracks({ devices:[kind],
                [kind === 'audio' ? 'micDeviceId' : 'cameraDeviceId']:selected || undefined });
        } finally { await client.device(kind,false); }
        if (closed) return;
        const source = track.getTrack();
        if (selected && source.getSettings().deviceId !== selected) throw Error('device changed');
        await conference.addTrack(track);
        if (closed) return;
        if (source.readyState !== 'live') throw Error('device stopped');
        const item = {track,el:kind === 'video' ? mount(track,tiles.get(null)) : null};
        local.set(kind,item);
        const lost = () => {
            if (local.get(kind) !== item || closed) return;
            stop(kind);
            report('设备已断开，请检查设备和系统授权后重试。');
        };
        source.addEventListener('ended',lost,{once:true});
        track.on(sdk.events.track.LOCAL_TRACK_STOPPED,lost);
        track.on(sdk.events.track.TRACK_MUTE_CHANGED,()=>{
            if (local.get(kind) === item && item.track.isMuted()) {
                stop(kind);
                report(kind === 'audio' ? '麦克风已静音。' : '摄像头已关闭。');
            }
        });
        track = undefined;
        await devices();
    } catch {
        report((kind === 'audio' ? '麦克风' : '摄像头')+'不可用，请检查设备和系统授权后重试。');
    } finally {
        if (track) await discard(track);
        busy.delete(kind);
        render(kind);
    }
}
function finish(state) {
    if (closed) return;
    closed = true;
    joined = false;
    clearInterval(clock);
    for (const kind of local.keys()) stop(kind);
    for (const track of remote.keys()) removeRemote(track);
    const notify = () => client.state(state);
    setTimeout(notify,700);
    Promise.resolve().then(()=>conference?.leave()).catch(()=>{}).then(()=>connection?.disconnect())
        .catch(()=>{}).finally(notify);
}
const failed = () => finish('failed');
function enter(room) {
    if (closed) return;
    conference = room;
    const ev = sdk.events.conference;
    for (const key of ['CONFERENCE_FAILED','KICKED','CONNECTION_INTERRUPTED','CONFERENCE_LEFT']) room.on(ev[key],failed);
    room.on(ev.TRACK_ADDED,addRemote);
    room.on(ev.TRACK_REMOVED,removeRemote);
    room.on(ev.USER_JOINED,(id,p)=>tile(id,p.getDisplayName()));
    room.on(ev.DISPLAY_NAME_CHANGED,(id,name)=>{ if (tiles.has(id)) tile(id,name); });
    room.on(ev.USER_LEFT,id=>{
        for (const track of remote.keys()) if (track.getParticipantId() === id) removeRemote(track);
        tiles.get(id)?.remove();
        tiles.delete(id);
    });
    const role = () => { if (joined) $('phase').textContent = room.isModerator() ? '主持人' : '已入会'; };
    room.on(ev.USER_ROLE_CHANGED,role);
    room.on(ev.CONFERENCE_JOINED,()=>{
        if (closed || joined) return;
        joined = true;
        document.body.classList.add('joined');
        reveal();
        client.state('joined');
        role();
        for (const kind of ['audio','video']) render(kind);
        $('settings').disabled = false;
        devices();
        const start = performance.now();
        clock = setInterval(()=>{
            const sec = Math.floor((performance.now()-start)/1000);
            $('clock').textContent = '本机 '+Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0');
        },1000);
    });
}
for (const kind of ['audio','video']) {
    render(kind);
    $(kind).onclick = ()=>toggle(kind);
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
$('settings').onclick = ()=>{ devices(); $('devices').showModal(); };
$('dismiss').onclick = ()=>$('devices').close();
const bar = document.querySelector('nav');
let idle;
function reveal() {
    clearTimeout(idle);
    bar.classList.remove('idle');
    idle = setTimeout(()=>{
        if (joined && !$('devices').open && !bar.matches(':hover,:has(:focus-visible)')) bar.classList.add('idle');
    },3300);
}
$('pin').onclick = ()=>{
    const fixed = document.body.classList.toggle('fixed');
    $('pin').ariaPressed = String(fixed);
    $('pin').ariaLabel = $('pin').title = fixed ? '恢复悬浮' : '固定到底栏';
    $('pin').firstChild.src = '/assets/jitsi/'+(fixed ? 'pinned' : 'pin')+'.svg';
};
for (const button of bar.querySelectorAll('button[aria-label]')) button.title = button.ariaLabel;
document.addEventListener('pointermove',reveal);
bar.addEventListener('focusin',reveal);
$('exit').onclick = ()=>finish('left');
window.onkeydown = event=>{
    reveal();
    if (event.key === 'F6' && !$('devices').open) {
        event.preventDefault();
        (joined ? $('audio') : $('exit')).focus();
    }
    if (event.key === 'F11') { event.preventDefault(); client.state('fullscreen'); }
};
async function start() {
    const config = await client.start();
    Object.assign(preferences,config.devices);
    $('room').textContent = config.name;
    $('room').title = config.origin;
    tile(null,config.nickname+'（我）');
    sdk.setLogLevel(sdk.logLevels.SILENT ?? sdk.logLevels.ERROR);
    await sdk.init({disableAudioLevels:false,enableAnalyticsLogging:false});
    if (!sdk.isWebRtcSupported()) return failed();
    const name = encodeURIComponent(config.name.toLowerCase()).toLowerCase();
    connection = new sdk.JitsiConnection(null,null,{ hosts:config.hosts,
        serviceUrl:location.origin+'/http-bind', enableWebsocketResume:false });
    const ev = sdk.events.connection;
    $('example').hidden = !config.simulation;
    connection.addEventListener(ev.CONNECTION_ESTABLISHED,()=>{
        try {
            if (closed) return;
            const room = connection.initJitsiConference(name,{p2p:{enabled:true,stunServers:[]},openBridgeChannel:true});
            enter(room);
            room.setDisplayName(config.nickname);
            room.join();
        } catch { failed(); }
    });
    connection.addEventListener(ev.CONNECTION_FAILED,failed);
    connection.addEventListener(ev.CONNECTION_DISCONNECTED,failed);
    connection.connect();
}
start().catch(failed);
