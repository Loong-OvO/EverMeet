'use strict';

const $ = id => document.getElementById(id);
const api = window.meeting;
const wording=(zh,en)=>document.documentElement.lang==='en'?en:zh;
const labels = { audioinput: '麦克风', videoinput: '摄像头', audiooutput: '扬声器' };
let roomDetails = {};
let active = false, joined = false, wasOnline = false;

function element(tag, text, className) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (className) el.className = className;
    return el;
}

function icon(el, name, label) {
    let img = el.querySelector('.glyph');
    if (!img) {
        img = element('img', '', 'glyph');
        img.alt = '';
        el.prepend(img);
    }
    el.dataset.icon = name;
    const source = 'assets/jitsi/' + name + '.svg';
    if (img.getAttribute('src') !== source) img.src = source;
    if (label) {
        el.setAttribute('aria-label', label);
        el.title = label;
    }
}
for (const el of document.querySelectorAll('[data-icon]')) icon(el, el.dataset.icon, el.getAttribute('aria-label'));

// Local preview never shares a stream with the meeting. A late permission
// response must not restart capture after leaving the device screen.
const streams = {}, generation = { audio: 0, video: 0 };
let context, animation, speaker, enumeration = 0;
const errorText = err => ({
    NotAllowedError: wording('权限已拒绝，请检查系统授权后重试。','Access denied. Check system permissions and retry.'),
    NotReadableError: wording('设备忙，请关闭占用设备的应用再试。','Device busy. Close other apps and retry.'),
    NotFoundError: wording('找不到设备，请连接后重试。','Device missing. Reconnect and retry.'),
    OverconstrainedError: wording('设备已更换，请重新选择。','Device changed. Choose it again.')
}[err.name] || wording('设备不可用，请刷新设备或检查驱动。','Device unavailable. Refresh devices or check drivers.'));

function deviceNotice(text, error = false) {
    $('check').classList.toggle('invalid', error);
    $('check').textContent = text || (streams.audio || streams.video
        ? wording('仅在本机预览，加入会议时停止测试。','Local preview only. Testing stops when you join.')
        : wording('入会时停止预览，默认关闭麦克风和摄像头。','Preview stops when you join. Your mic and camera start off.'));
}

async function enumerate() {
    const request = ++enumeration;
    const devices = await navigator.mediaDevices.enumerateDevices();
    if (request !== enumeration) return;
    for (const [kind, label] of Object.entries(labels)) {
        const select = $(kind);
        const previous = select.value;
        const found = devices.filter(d => d.kind === kind && d.deviceId && d.deviceId !== 'default');
        select.replaceChildren(new Option('系统默认', ''),
            ...found.map((d,i) => new Option(d.label || label + (i + 1), d.deviceId)));
        if (found.some(d => d.deviceId === previous)) select.value = previous;
    }
}
function refreshLocal() {
    enumerate().catch(() => deviceNotice('设备列表暂不可用。', true));
}
function previewState(kind, enabled) {
    const mic = kind === 'audio';
    const button = $(mic ? 'micTest' : 'camTest');
    button.setAttribute('aria-pressed', String(enabled));
    if (mic) icon(button, enabled ? 'mic' : 'mic-slash', enabled ? wording('停止测试麦克风','Stop mic test') : wording('测试麦克风','Test microphone'));
    else {
        icon(button, enabled ? 'video' : 'video-off', enabled ? wording('关闭预览','Stop preview') : wording('预览摄像头','Preview camera'));
        $('initial').hidden = enabled;
        $('preview').hidden = !enabled;
    }
}
function release(kind) {
    ++generation[kind];
    streams[kind]?.getTracks().forEach(t => t.stop());
    delete streams[kind];
    if (kind === 'audio') {
        cancelAnimationFrame(animation);
        context?.close();
        context = undefined;
        $('level').value = 0;
    } else $('preview').srcObject = null;
    previewState(kind, false);
    $(kind === 'audio' ? 'micTest' : 'camTest').disabled = false;
    deviceNotice();
}
function meter(stream) {
    context = new AudioContext();
    const analyser = context.createAnalyser();
    context.createMediaStreamSource(stream).connect(analyser);
    const values = new Float32Array(512);
    function update() {
        analyser.getFloatTimeDomainData(values);
        $('level').value = Math.min(1, Math.max(...values.map(Math.abs)) * 3);
        animation = requestAnimationFrame(update);
    }
    update();
}
async function testDevice(kind) {
    const request = ++generation[kind];
    const button = $(kind === 'audio' ? 'micTest' : 'camTest');
    const id = $(kind + 'input').value;
    button.disabled = true;
    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            [kind]: { ...(id && { deviceId: { exact:id } }), ...(kind === 'audio' && { echoCancellation:true, noiseSuppression:true }) }
        });
        if (request !== generation[kind]) return stream.getTracks().forEach(t => t.stop());
        streams[kind] = stream;
        stream.getTracks()[0].onended = () => {
            if (request !== generation[kind]) return;
            release(kind);
            deviceNotice('设备已断开，请重新选择。', true);
        };
        if (kind === 'audio') meter(stream);
        else $('preview').srcObject = stream;
        previewState(kind, true);
        deviceNotice();
        refreshLocal();
    } catch (err) {
        if (request === generation[kind]) {
            release(kind);
            deviceNotice(errorText(err), true);
        }
    } finally {
        if (request === generation[kind]) button.disabled = false;
    }
}
for (const kind of ['audio','video']) {
    const button = $(kind === 'audio' ? 'micTest' : 'camTest');
    button.onclick = () => streams[kind] ? release(kind) : testDevice(kind);
    $(kind + 'input').onchange = () => {
        if (streams[kind] || button.disabled) {
            release(kind);
            testDevice(kind);
        }
    };
}
function stopSpeaker() {
    speaker?.close();
    speaker = undefined;
    $('listen').disabled = false;
}
$('listen').onclick = async () => {
    const ctx = speaker = new AudioContext();
    $('listen').disabled = true;
    try {
        if ($('audiooutput').value) await ctx.setSinkId($('audiooutput').value);
        if (ctx !== speaker) return;
        const tone = ctx.createOscillator(), gain = ctx.createGain();
        gain.gain.value = .04;
        tone.connect(gain).connect(ctx.destination);
        tone.onended = () => { if (speaker === ctx) stopSpeaker(); };
        tone.start();
        tone.stop(ctx.currentTime + .55);
    } catch (err) {
        if (ctx === speaker) {
            stopSpeaker();
            deviceNotice(errorText(err), true);
        }
    }
};
$('platform').textContent = navigator.platform.startsWith('Win')
    ? 'Windows 仅支持排除本客户端进程树的采集。切换输出后请重新测试。'
    : 'Linux 仅支持可验证的原生 PipeWire 立体声，代理和混音输出不可用。';
navigator.mediaDevices.ondevicechange = () => { if (!$('setup').hidden) refreshLocal(); };

function prepare(show) {
    api.preview(show);
    $('lobby').classList.toggle('preparing', show);
    $('prepare').hidden = show;
    $('setup').hidden = $('back').hidden = !show;
    if (show) {
        refreshLocal();
        $('micTest').focus({ preventScroll:true });
    } else {
        release('audio');
        release('video');
        stopSpeaker();
        $('isolation').open = false;
        $('prepare').focus();
    }
    window.scrollTo(0, 0);
}
$('prepare').onclick = () => prepare(true);
$('back').onclick = () => prepare(false);
$('privacy').onclick = () => {
    api.sites();
    $('privacyInfo').showModal();
};
window.resetJoinError = () => message();
api.onSites((list,message)=>{
    $('siteResult').textContent = message || '';
    $('trusted').replaceChildren();
    if (!list.length) $('trusted').append(element('p',wording('暂无已信任的站点','No trusted sites')));
    for (const origin of list) {
        const row = element('div','','row');
        const revoke = element('button',wording('撤销信任','Revoke trust'));
        const clear = element('button',wording('清除登录状态','Clear sign-in'),'plain');
        clear.onclick = ()=>api.sites(origin,'clear');
        revoke.onclick = ()=>api.sites(origin);
        row.append(element('p',origin),revoke,clear);
        $('trusted').append(row);
    }
});
api.onTrust(origin=>{
    $('trustSite').textContent = origin;
    $('trust').showModal();
});
$('trust').onclose = ()=>{
    const allow = $('trust').returnValue === 'trust';
    api.trust(allow);
    if (!allow) message(wording('未连接到此站点','No connection made'),true);
};
$('trustNow').onclick = ()=>$('trust').close('trust');
$('trustClose').onclick = $('deny').onclick = ()=>$('trust').close('deny');
$('trust').oncancel = ()=>{ $('trust').returnValue = 'deny'; };
$('connecting').oncancel = $('cancelConnect').onclick = ()=>api.cancel();
api.onSdk(({origin,login,notice,code,waiting})=>{
    if (waiting) {
        $('connecting').close();
        $('lobby').hidden = $('prepare').hidden = true;
    } else if (origin) {
        $('connectSite').textContent = origin;
        $('connectTitle').textContent = login ? wording('正在等待主持人登录','Waiting for host sign-in') : wording('正在连接会议','Connecting');
        $('connecting').showModal();
    } else {
        $('connecting').close();
        $('diagnostics').close();
        $('lobby').hidden = $('prepare').hidden = false;
        message(notice,notice === '你已离开会议' || notice?.startsWith('已取消'));
        if (code) $('problem').append(' ',element('span',code,'tag'));
        $('joinNow').focus();
    }
});
api.onSdkReady(()=>{
    $('connecting').close();
    $('lobby').hidden = $('prepare').hidden = true;
    if ($('remember').checked && /^https:\/\/[^/@?#\s]+\/[a-zA-Z0-9_-]{1,48}$/.test($('url').value)) {
        const href = new URL($('url').value).href;
        localStorage.rooms = JSON.stringify([{href,name:$('name').value.trim()},...savedRooms().filter(r=>r.href!==href)].slice(0,6));
        recent();
    }
});
$('dismiss').onclick = () => $('privacyInfo').close();

// Match the main process policy before releasing the preview. It always
// validates independently, including when restoring an older saved room.
function destination() {
    const raw = $('url').value.trim();
    try {
        if (raw.length > 2048 || !/^https:\/\/[^/\s@]+\//i.test(raw) || /[\x00-\x1f\\?#]/.test(raw)) return;
        const url = new URL(raw);
        const last = decodeURIComponent(url.pathname.split('/').at(-1));
        if (last && !/[%/\\?#\x00-\x1f]/.test(last)) return url;
    } catch { /* Incomplete input or invalid path encoding. */ }
}
function message(text, notice = false) {
    $('problem').hidden = !text;
    $('problem').classList.toggle('notice', notice);
    $('problem').textContent = text || '';
}
function validateLink(required = false,refresh = false) {
    const url = destination();
    const invalid = !url && (required || Boolean($('url').value));
    $('url').setAttribute('aria-invalid', String(invalid));
    $('origin').classList.toggle('invalid', invalid);
    $('origin').textContent = url ? wording('即将访问 ','Joining ') + url.origin : invalid
        ? wording('请输入 HTTPS 房间链接，去掉凭据、参数和片段。','Enter an HTTPS meeting link without credentials, query or fragment.') : wording('请使用你信任的 HTTPS 会议链接','Use an HTTPS meeting link you trust');
    if(!refresh)message();
    return url;
}
new MutationObserver(()=>{
    $('prepare').querySelector('span').textContent=wording('检查设备','Check devices');
    $('back').querySelector('span').textContent=wording('返回首页','Home');
    $('lobby').ariaLabel=wording('会前准备','Before joining');
    validateLink($('url').getAttribute('aria-invalid')==='true',true);
    if(!$('check').classList.contains('invalid'))deviceNotice();
}).observe(document.documentElement,{attributeFilter:['lang']});
$('url').oninput = () => validateLink();
$('name').oninput = () => {
    $('name').removeAttribute('aria-invalid');
    $('initial').textContent = Array.from($('name').value.trim())[0] || '';
    if (!$('initial').textContent) icon($('initial'), 'user');
    message();
};
function savedRooms() {
    try {
        const rooms = JSON.parse(localStorage.rooms || '[]');
        return rooms.filter(r => typeof r?.name === 'string' && /^https:\/\/[^/@?#\\\s]+\/[a-zA-Z0-9_-]{1,48}$/.test(r.href)
            && URL.canParse(r.href)).slice(0, 6);
    } catch { return []; }
}
function recent() {
    const saved = savedRooms();
    $('recent').replaceChildren();
    $('clear').hidden = !saved.length;
    if (!saved.length) $('recent').append(element('p', '暂无记录'));
    for (const { href, name } of saved) {
        const url = new URL(href);
        const button = element('button', url.pathname.slice(1));
        button.append(element('small', url.origin));
        button.onclick = () => {
            $('url').value = href;
            $('name').value = name;
            validateLink();
            $('name').oninput();
            $('name').focus();
        };
        $('recent').append(button);
    }
}
$('clear').onclick = () => {
    localStorage.removeItem('rooms');
    recent();
    $('url').focus();
};
recent();
window.submitRoom = joinMode => {
    const url = validateLink(true);
    if (!url) return $('url').focus();
    const name = $('name').value;
    if (!name.trim() || /[\x00-\x1f\\?#]/.test(name)) {
        $('name').setAttribute('aria-invalid', 'true');
        message('请填写昵称，去掉反斜杠、问号和井号。');
        return $('name').focus();
    }
    const devices = Object.fromEntries(Object.keys(labels).map(key => [key,
        $(key).value ? $(key).selectedOptions[0].text : '']));
    prepare(false);
    // Use only the validated invitation, never a post-login URL or config fragment.
    roomDetails = meetingInfo.room(url,name.trim());
    $('roomName').textContent = roomDetails.name;
    $('info').ariaLabel = $('info').title = '会议详情  ' + roomDetails.name;
    $('site').textContent = url.origin;
    $('shareIdentity').dataset.explanation = '会议中会多一位“' + name.trim() + '（共享）”，方便分开调节人声和共享音量。';
    api.open(url.href, name, { mode:joinMode, remember: $('remember').checked, devices, keys:savedKeys(), sound:soundPreferences });
};

const panels = {
    tools: ['more', '更多操作'], share: ['sharePane', '共享屏幕'], mixer: ['mixPane', '混音与观看'],
    settings: ['devicePane', '设置'], sound: ['soundPane', '共享音频'], metrics: ['statPane', '接收统计'], keyHelp: ['keys', '键盘快捷键'],
    help: ['waiting', '入会帮助'], leave: ['confirmPane', '退出全部会议？'], reconnect: ['confirmPane', '重新连接？']
};
const anchors = ['info','duration','network'];
let panel, hideTimer, soundFrom, popup, deviceFocus, staleTimer;
let pinned = false, native = false, hover = false, held = false, quiet = false, guestSelected = false;
let snapshot = {}, stale = false, full = false, focus;
let titleTimer, titleVisible = false, overTitle = false, usingTitle = false;
function revealTitle() {
    clearTimeout(titleTimer);
    if (!full || !active) return;
    if (!titleVisible) {
        titleVisible = true;
        layout();
    }
    if (!popup && !overTitle && !usingTitle && !panel) {
        titleTimer = setTimeout(() => {
            titleVisible = false;
            layout();
        },2500);
    }
}
const overflow = ['settings','mixer','people','chat'];
function toolbar() {
    const stopping = !$('stop').hidden ? 'stop' : !$('stopPrimary').hidden ? 'stopPrimary' : '';
    const compact = innerWidth < (stopping ? 830 : 680);
    const tiny = innerWidth < 385;
    const docked = pinned || native || Boolean(panel) || !joined;
    const count = innerWidth < 440 ? 0 : innerWidth < 490 ? 1 : innerWidth < 570 ? 2 : 4;
    const direct = overflow.slice(0,count);
    for (const key of overflow) $(key).classList.toggle('direct', joined && direct.includes(key));
    let ids;
    if (native) ids = ['returnPlus',stopping];
    else if (!joined) ids = ['help','retry','tools','leave'];
    else if (quiet) ids = [stopping];
    else ids = ['mic','audioMenu','camera','videoMenu','share',stopping,
        ...['mixer','people','chat','settings'].filter(id => direct.includes(id)), 'tools','pin','leave'];
    const items = ids.filter(id => id && !$(id).hidden).map(id => {
        const el = $(id);
        return {
            id, disabled:el.disabled, label:el.ariaLabel || el.textContent,
            icon:el.dataset.icon, style:el.className, pressed:el.ariaPressed, expanded:el.ariaExpanded,
            keys:el.getAttribute('aria-keyshortcuts'),
            text:['help','retry','returnPlus'].includes(id) || (id === stopping && (native || quiet || innerWidth >= 830))
        };
    });
    return {compact,tiny,docked,items};
}
function layout() {
    if (!active) return;
    const bar = toolbar();
    const bottom = bar.docked ? bar.compact ? 52 : 64 : 0;
    $('call').style.setProperty('--dock',bottom+'px');
    const info = meetingInfo(snapshot,roomDetails,stale,guestSelected);
    $('duration').textContent = info.time;
    $('duration').ariaLabel = $('duration').title = '会议时长  ' + info.time;
    $('network').dataset.state = info.state;
    $('network').ariaLabel = $('network').title = '主会议网络  ' + info.label;
    const anchor = popup && $(popup).getBoundingClientRect();
    const top = $('titlebar').getBoundingClientRect().bottom;
    const available = innerHeight-top-96;
    api.layout({
        top, bottom, joined, native, bar, focus, full,
        title:full && titleVisible ? {
            fullscreen:true, roomName:roomDetails.name, phase:$('phase').textContent, joined, popup,
            network:info.state, label:$('network').title, duration:info.time, status:$('status').textContent
        } : null,
        side:panel ? $('drawer').offsetWidth : 0, covered:Boolean(panel && innerWidth < 850),
        popup:popup && { ...info[popup], id:popup, anchor:anchor.left+anchor.width/2,
            compact:available < 405, tiny:available < 345 }
    });
    focus = undefined;
}
const resize = new ResizeObserver(() => layout());
resize.observe($('titlebar'));
resize.observe($('summary'));
window.onresize = layout;

function wake() {
    clearTimeout(hideTimer);
    if (quiet) {
        quiet = false;
        $('call').classList.remove('quiet');
        layout();
    }
    if (joined && !panel && !popup && !native && !pinned && !hover && !held) {
        hideTimer = setTimeout(() => {
            quiet = true;
            $('call').classList.add('quiet');
            layout();
        }, 3500);
    }
}
function showPopup(next,restore = false) {
    const old = popup;
    popup = next;
    revealTitle();
    guestSelected = false;
    for (const key of anchors) $(key).ariaExpanded = String(key === popup);
    if (restore && old) {
        focus = full ? old : 'host';
        if (!full) $(old).focus({preventScroll:true});
    }
    wake();
    layout();
}
for (const id of anchors) {
    $(id).setAttribute('aria-haspopup','dialog');
    $(id).onclick = () => showPopup(popup === id ? null : id);
}
window.addEventListener('pointerdown',event => {
    if (popup && !event.target.closest('#info,#duration,#network')) showPopup(null);
});
window.addEventListener('pointermove',() => {
    hover = false;
    if (active) wake();
});
$('fullscreen').onclick = () => api.fullscreen(!full);
api.onFullscreen(enabled => {
    full = enabled;
    overTitle = usingTitle = titleVisible = false;
    $('titlebar').inert = full && active;
    revealTitle();
    icon($('fullscreen'),enabled ? 'exit-fullscreen' : 'enter-fullscreen',enabled ? '退出全屏' : '进入全屏');
    layout();
});
function pin(enabled) {
    pinned = enabled;
    $('pin').ariaPressed = String(pinned);
    icon($('pin'),pinned ? 'pinned' : 'pin',pinned ? '取消固定' : '固定到底栏');
    wake();
    layout();
}
$('pin').onclick = () => pin(!pinned);
function webMode(enabled) {
    native = enabled;
    focus = enabled ? 'page' : 'tools';
    showPanel(null,false);
}
$('native').onclick = () => webMode(true);
$('returnPlus').onclick = () => webMode(false);
for (const [id,target] of [['audioMenu','audioDevices'],['videoMenu','videoDevices']]) {
    $(id).onclick = () => {
        deviceFocus = target;
        showPanel('settings');
    };
}
api.onChrome((type,value) => {
    if (!active) return;
    if (type === 'edge') return revealTitle();
    if (type === 'title' && full && [...anchors,'fullscreen'].includes(value)) return $(value).click();
    if (type === 'overTitle' || type === 'usingTitle') {
        if (type === 'overTitle') overTitle = value;
        else usingTitle = value;
        if (full && titleVisible) revealTitle();
        return;
    }
    if (type === 'dismiss' && popup) return showPopup(null,true);
    if (type === 'outside' && popup) return showPopup(null);
    if (type === 'escape') {
        if (popup) showPopup(null,true);
        else if (panel) goBack();
        else if (full) api.fullscreen(false);
        else { focus = 'page'; layout(); }
        return;
    }
    if (type === 'fallback') return webMode(true);
    if (type === 'action') {
        if (value === 'networkPeer' && popup === 'network') {
            guestSelected = !guestSelected;
            return layout();
        }
        if (popup) showPopup(null);
        if (['mic','camera','audioMenu','videoMenu','people','chat','mixer','settings','invite','tools','pin','leave',
            'help','retry','stop','stopPrimary','share','keyHelp','returnPlus'].includes(value)) $(value).click();
        return;
    }
    if (type === 'cycle') {
        if (popup) return showPopup(null,true);
        if (full && (value === 'page' || !titleVisible)) {
            usingTitle = true;
            focus = 'info';
            revealTitle();
        } else focus = held ? 'page' : native ? 'returnPlus' : joined ? 'mic' : 'tools';
        wake();
        layout();
    }
    if (type === 'hover') hover = value;
    if (type === 'wake') hover = false;
    if (type === 'held') held = value;
    // The persistent stop button must not move under the pointer.
    if (quiet && hover && (mode || pendingScreen)) return;
    if (['hover','held','wake','outside'].includes(type)) wake();
});
function showPanel(next, restore = true) {
    if (popup) showPopup(null);
    if (next !== 'settings') deviceFocus = undefined;
    const old = panel;
    if (next === 'sound') {
        soundFrom = { panel:old, scroll:$('panes').scrollTop, trigger:old === 'share' ? 'shareSound' : 'sound' };
        $('soundNotice').textContent = '';
        renderSound();
    }
    if (old === 'sound') $('diagnostic').open = false;
    if (!next) {
        if (!mode && !pendingScreen && $('captureError').hidden) resetShare();
        changing = false;
        clearTone();
    }
    if (next === 'share') shareForm();
    panel = next;
    if (panel || titleVisible) revealTitle();
    wake();
    for (const key of Object.keys(panels)) $(key).setAttribute('aria-expanded', String(key === next));
    $('drawer').hidden = !next;
    if (next) {
        focus = 'host';
        const [section, title] = panels[next];
        for (const child of $('panes').children) child.hidden = child.id !== section;
        $('previous').hidden = !['settings', 'sound', 'metrics', 'keyHelp', 'reconnect'].includes(next);
        $('previous').setAttribute('aria-label', '返回' + panels[next === 'sound' ? soundFrom.panel : 'tools'][1]);
        $('panelTitle').textContent = title;
        $('panes').scrollTop = 0;
        if (next === 'settings' && old !== 'sound') api.action('devices');
        if (section === 'confirmPane') {
            const leaving = next === 'leave';
            $('question').textContent = leaving
                ? '主会议和共享窗口都会关闭。其他参会者可以继续会议。'
                : '当前会议和共享窗口会关闭，你可能需要重新验证身份。';
            $('confirm').textContent = leaving ? '退出全部' : '重新连接';
            $('cancel').focus();
        } else $('panelTitle').focus();
    } else if (restore && old) {
        focus = $(old).disabled ? 'tools' : old;
    }
    layout();
}
for (const key of Object.keys(panels)) {
    $(key).setAttribute('aria-controls', 'drawer');
    $(key).onclick = () => showPanel(panel === key ? null : key);
}
$('close').onclick = $('continue').onclick = () => showPanel(null);
$('shareSound').onclick = () => showPanel('sound');
function goBack() {
    if (panel !== 'sound') return showPanel($('previous').hidden ? null : 'tools');
    showPanel(soundFrom.panel);
    $('panes').scrollTop = soundFrom.scroll;
    const trigger = $(soundFrom.trigger);
    if (trigger.getClientRects().length) trigger.focus({preventScroll:true});
}
$('previous').onclick = goBack;
$('cancel').onclick = () => showPanel(panel === 'reconnect' ? 'tools' : null);
$('confirm').onclick = () => {
    if (panel === 'leave') api.leave();
    if (panel === 'reconnect') api.action('retry');
    showPanel(null);
};
$('retry').onclick = () => api.action('retry');
for (const key of ['mic','camera','people','chat','invite']) {
    $(key).onclick = () => {
        if (['people','chat','invite'].includes(key)) showPanel(null);
        api.action(key);
    };
}
window.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'F11') {
        event.preventDefault();
        return api.fullscreen(!full);
    }
    if ($('diagnostics').open) return;
    if (event.key === 'Escape') {
        if (!active && !$('setup').hidden) prepare(false);
        else if (popup) showPopup(null,true);
        else if (panel) goBack();
        else if (full && !$('privacyInfo').open) api.fullscreen(false);
        return;
    }
    if (active && event.key === 'F6') {
        event.preventDefault();
        if (full) {
            usingTitle = true;
            focus = 'info';
            revealTitle();
        } else focus = native ? 'returnPlus' : joined ? 'mic' : 'tools';
        wake();
        layout();
        return;
    }
    if (!active || event.target.matches('input, select, textarea, [contenteditable]')) return;
    if (panel === 'leave' || panel === 'reconnect') return;
    const key = { m:'mic', v:'camera', p:'people', c:'chat', d:'share', '?':'keyHelp' }[event.key.toLowerCase()];
    if (key && !$(key).disabled) {
        event.preventDefault();
        wake();
        $(key).click();
    }
});

const defaultKeys = {mic:'Control+Shift+M',stop:'Control+Shift+X'};
function savedKeys() {
    try { return JSON.parse(localStorage.shortcuts) || defaultKeys; }
    catch { return defaultKeys; }
}
function shortcutLabel(accel) {
    return accel.replace('Control','Ctrl').replaceAll('+',' + ');
}
for (const id of ['micKey','stopKey']) {
    $(id).add(new Option('停用',''));
    for (const group of ['Control+Shift+','Control+Alt+']) {
        for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') $(id).add(new Option(shortcutLabel(group+letter),group+letter));
    }
    $(id).onchange = () => { $('keyResult').textContent = ''; };
}
let appliedKeys;
function updateKeys(keys) {
    if (!keys?.map) return;
    const signature = JSON.stringify(keys);
    if (signature === appliedKeys) return;
    appliedKeys = signature;
    const {map,unavailable} = keys;
    $('micKey').value = map.mic;
    $('stopKey').value = map.stop;
    $('mic').setAttribute('aria-keyshortcuts',['M',map.mic].filter(Boolean).join(' '));
    for (const id of ['stop','stopPrimary']) {
        if (map.stop) $(id).setAttribute('aria-keyshortcuts',map.stop);
        else $(id).removeAttribute('aria-keyshortcuts');
    }
    $('shortcuts').textContent = unavailable.length
        ? unavailable.map(shortcutLabel).join('、') + ' 已占用或受限，仅在客户端面板和观看窗口内尝试响应。' : '';
}
$('saveKeys').onclick = () => {
    const mic = $('micKey').value, stop = $('stopKey').value;
    if (mic && mic === stop) {
        $('keyResult').textContent = '两个操作不能使用同一快捷键。';
        return;
    }
    api.action('keys',{mic,stop});
};
$('resetKeys').onclick = () => api.action('keys',defaultKeys);
api.onKeys(keys => {
    appliedKeys = undefined;
    updateKeys(keys);
    localStorage.shortcuts = JSON.stringify(keys.map);
    $('keyResult').textContent = '快捷键已保存';
});

// The target profile is a request. Only the bridge can report actual capture
// and receive measurements. Opening the guest is not proof of capture.
let changing = false, capability = {}, mode = '', pendingScreen = false;
const fields = ['width','height','fps','hint','kbps'];
const soundNames = {auto:'自动', balanced:'均衡', hifi:'高保真', custom:'自定义'};
let soundPreferences, currentSound;
try { soundPreferences = shareAudio.preferences(JSON.parse(localStorage.shareAudio)); }
catch { soundPreferences = shareAudio.preferences(); }

// Edits affect the next guest only. Polls update live observations separately
// so they cannot overwrite an input in progress or the frozen target.
function renderSound() {
    const {preset,custom} = soundPreferences;
    for (const radio of document.querySelectorAll('#soundPresets input')) radio.checked = radio.value === preset;
    $('soundFields').hidden = preset !== 'custom';
    $('audioRate').value = custom.kbps;
    $('channels').value = custom.stereo ? 'stereo' : 'mono';
    $('rateHelp').textContent = '';
    $('soundName').textContent = soundNames[preset];
    soundLink();
}
function saveSound(next, reset = false) {
    soundPreferences = shareAudio.preferences(next);
    api.action('sound',soundPreferences);
    try {
        if (reset) localStorage.removeItem('shareAudio');
        else localStorage.shareAudio = JSON.stringify(soundPreferences);
        $('soundNotice').textContent = reset ? '共享音质已恢复默认。' : '';
    } catch {
        $('soundNotice').textContent = '本机保存失败，仅本次有效。';
    }
}
$('soundPresets').onchange = event => {
    saveSound({...soundPreferences,preset:event.target.value});
    renderSound();
};
$('channels').onchange = () => saveSound({preset:'custom',
    custom:{...soundPreferences.custom,stereo:$('channels').value === 'stereo'}});
$('audioRate').onfocus = () => { $('rateHelp').textContent = '可设为 24 到 256 kbps。'; };
$('audioRate').oninput = () => {
    const kbps = $('audioRate').valueAsNumber;
    const valid = shareAudio.validRate(kbps);
    $('rateHelp').textContent = valid ? '' : '请输入 24 到 256 的整数。';
};
$('audioRate').onblur = () => {
    const kbps = $('audioRate').valueAsNumber;
    if (shareAudio.validRate(kbps)) {
        $('rateHelp').textContent = '';
        if (kbps !== soundPreferences.custom.kbps) saveSound({preset:'custom',custom:{...soundPreferences.custom,kbps}});
    } else {
        $('audioRate').value = soundPreferences.custom.kbps;
        $('rateHelp').textContent = '超出范围，已保留上次有效值。';
    }
};
$('resetSound').onclick = () => {
    saveSound(undefined,true);
    renderSound();
};
function wantsSound() {
    return $('independent').checked && ['audio','both'].includes($('source').value);
}
function soundLink() {
    const live = mode && !changing;
    const link = $('shareSound');
    const parent = $(live ? 'liveSound' : 'draftSound');
    if (link.parentElement !== parent) parent.append(link);
    const limited = !live && !!capability.reason && !wantsSound();
    link.hidden = !$('independent').checked || !(live ? currentSound : wantsSound() || limited);
    $('soundLabel').textContent = limited ? '系统声音受限' : '共享音质';
    const preset = live && currentSound ? currentSound.preset : soundPreferences.preset;
    $('shareSoundName').textContent = limited ? '查看设置' : soundNames[preset];
    $('tone').disabled = !!mode || pendingScreen || !$('independent').checked;
    $('toneHelp').textContent = $('tone').disabled ? '请在新建独立共享前选择测试音。'
        : '参会者将听到左右交替的测试音，请先征得同意。';
}
function soundStatus(data, sending, state) {
    const target = data.audioTarget;
    currentSound = target;
    const output = data.audioOutput;
    $('activeSound').hidden = !target;
    $('soundScope').textContent = target ? '更改在下次开启或重选共享时生效。' : '仅用于独立共享的系统声音。';
    const reason = (wantsSound() && data.captureError) || capability.reason;
    $('soundReason').hidden = !reason;
    $('soundReason').textContent = reason || '';
    $('soundLimit').hidden = true;
    if (!target) return;
    $('currentPreset').textContent = soundNames[target.preset];
    $('soundGoal').textContent = (target.stereo ? '立体声' : '单声道')
        + (target.kbps ? '，上限 ' + target.kbps + ' kbps' : '，自动码率');
    const mono = target.stereo && output?.stereo === false;
    $('soundChannels').textContent = !sending ? '待确认' : !target.stereo ? '已混为单声道'
        : mono ? '仅协商到单声道' : output?.stereo ? '协商允许立体声' : '协商未确认';
    $('soundRate').textContent = !sending ? state : output?.kbps != null ? output.kbps + ' kbps' : '等待统计';
    let limit = '';
    if (sending && target.kbps && (!output?.cap || output.cap > target.kbps * 1000)) limit = '码率上限未确认';
    else if (sending && output?.cap && (!target.kbps || output.cap < target.kbps * 1000)) {
        limit = '发送上限为 ' + output.cap / 1000 + ' kbps';
    }
    $('capNote').hidden = !limit;
    $('capNote').textContent = limit;
    const warning = [sending && mono && '仅协商到单声道',limit].filter(Boolean).join('，');
    $('soundLimit').hidden = !warning;
    $('soundLimit').textContent = warning;
}
renderSound();
function clearTone() {
    $('testSource')?.remove();
}
$('tone').onclick = () => {
    if (!joined || mode || pendingScreen || !$('independent').checked) return;
    clearTone();
    const tone = new Option('画面和测试音','tone',false,true);
    tone.id = 'testSource';
    $('source').add(tone);
    showPanel('share');
    $('source').focus();
};
function setPreset() {
    const values = sharePresets[$('quality').value];
    if (!values) {
        $('advanced').open = true;
        return;
    }
    fields.forEach((id,index) => { $(id).value = values[index] ?? ''; });
}
function quality() {
    const independent = $('independent').checked;
    $('shareIdentity').textContent = independent ? $('shareIdentity').dataset.explanation || ''
        : '用当前身份共享画面，麦克风保持原样。';
    if (!independent) $('source').value = 'video';
    $('source').disabled = !independent;
    $('source').parentElement.hidden = !independent;
    const source = $('source').value;
    const video = source !== 'audio';
    $('preset').hidden = $('quality').disabled = $('advanced').hidden = !video;
    for (const key of fields) $(key).disabled = !video;
    if (source !== 'tone') clearTone();
    soundLink();
    $('scope').textContent = (video ? (capability.portal ? '在系统窗口中选择要共享的内容。' : '所选整屏的窗口和通知都将可见。') : '')
        + (wantsSound() ? capability.scope || '' : '')
        + (source === 'tone' ? '参会者将听到测试音，请先征得同意。' : '');
    $('audioReason').hidden = !independent || !capability.reason;
    $('audioReason').textContent = capability.reason || '';
}
function resetShare() {
    $('independent').checked = true;
    $('source').value = 'video';
    $('advanced').open = $('diagnostic').open = false;
    clearTone();
    $('quality').value = 'balanced';
    setPreset();
    changing = false;
}
$('quality').onchange = setPreset;
$('independent').onchange = $('source').onchange = shareForm;
for (const id of fields) {
    $(id).oninput = () => {
        const values = sharePresets[$('quality').value];
        if (values && fields.some((key,i) => $(key).value !== String(values[i] ?? ''))) $('quality').value = 'custom';
    };
    $(id).oninvalid = () => { $('advanced').open = true; };
}
setPreset();
quality();
function shareForm() {
    quality();
    const sharing = Boolean(mode);
    $('guest').hidden = !sharing;
    $('shareOptions').hidden = (sharing && !changing) || pendingScreen;
    $('choice').hidden = changing;
    $('restart').hidden = !changing;
    $('restart').textContent = mode === 'primary' ? '重新选屏会停止当前画面。' : '重选会停止当前共享，共享成员需重新入会。';
    $('reselect').textContent = changing ? '取消重选' : '重新选择';
    $('launch').hidden = mode === 'primary' && !changing;
    $('launch').formNoValidate = sharing && !changing;
    $('launch').disabled = !joined || pendingScreen || ((!sharing || changing) && wantsSound() && !capability.available);
    $('launch').textContent = pendingScreen ? '等待选屏' : changing ? '确认重选' : sharing ? '返回共享窗口' : '开启共享';
}
$('reselect').onclick = () => {
    changing = !changing;
    shareForm();
    if (changing) (mode === 'primary' ? $('quality') : $('source')).focus();
};
$('shareForm').onsubmit = event => {
    event.preventDefault();
    if (!joined || pendingScreen || (mode === 'primary' && !changing)) return;
    if (mode === 'guest' && !changing) return api.share();
    const independent = $('independent').checked;
    const video = $('source').value !== 'audio';
    const systemAudio = wantsSound();
    if (systemAudio && !capability.available) return;
    const options = { independent, video, systemAudio, mode:video ? $('quality').value : 'balanced',
        ...Object.fromEntries(fields.map(id => [id,$(id).value])),
        tone:independent && $('source').value === 'tone' };
    if (changing) {
        api.action('reselect', options);
        changing = false;
        shareForm();
    } else api.share(options);
    clearTone();
    quality();
    $('panes').scrollTop = 0;
};
$('stop').onclick = () => api.stop();
$('stopPrimary').onclick = () => api.action('stopPrimary');
const defaults = { voiceDefault:100, shareDefault:100, attenuation:25 };
function syncPreferences() {
    $('attenuationRow').hidden = !$('duck').checked;
    for (const key of Object.keys(defaults)) $(key).previousElementSibling.value = $(key).value + '%';
}
function applyPreferences(reset = false) {
    syncPreferences();
    if (joined) api.action('preferences', { voice:$('voiceDefault').value / 100, share:$('shareDefault').value / 100,
        attenuation:$('attenuation').value / 100, duck:$('duck').checked, reset });
}
function savePreferences() {
    const values = { duck:$('duck').checked };
    for (const key of Object.keys(defaults)) values[key] = Number($(key).value);
    localStorage.setItem('playback',JSON.stringify(values));
    localStorage.removeItem('duck');
    applyPreferences();
}
function readPreferences() {
    let settings;
    try { settings = JSON.parse(localStorage.playback || 'null'); } catch { /* damaged local preference */ }
    $('duck').checked = settings ? settings.duck === true : localStorage.duck === 'true';
    for (const [key,defaultLevel] of Object.entries(defaults)) {
        const value = settings?.[key];
        $(key).value = Number.isInteger(value) && value >= 0 && value <= 100 ? value : defaultLevel;
        $(key).oninput = syncPreferences;
        $(key).onchange = savePreferences;
    }
    syncPreferences();
}
readPreferences();
$('duck').onchange = savePreferences;
$('resetLevels').onclick = () => {
    localStorage.removeItem('playback');
    localStorage.removeItem('duck');
    readPreferences();
    for (const {input} of playback.values()) delete input.dataset.restore;
    applyPreferences(true);
};
const confirmed = { gain:100, shareGain:100 };
// Mute a single route without touching conference mute, other routes or the
// listener's previous setting. Keep the slider usable while it is at zero.
function addMute(input, title) {
    const label = input.closest('label');
    const row = element('div', '', 'volume');
    label.before(row);
    const button = element('button');
    button.type = 'button';
    row.append(button, label);
    const update = () => {
        const muted = input.value === '0';
        button.disabled = input.disabled;
        button.setAttribute('aria-pressed', String(muted));
        icon(button, muted ? 'volume-off' : 'volume-up', (muted ? '恢复音量 ' : '静音 ') + title);
    };
    button.onclick = () => {
        if (input.value !== '0') {
            input.dataset.restore = input.value;
            input.value = '0';
        } else input.value = input.dataset.restore || '100';
        input.dispatchEvent(new Event('input'));
        input.dispatchEvent(new Event('change'));
    };
    update();
    return update;
}
const syncMute = {
    gain: addMute($('gain'), '我的麦克风发送'),
    shareGain: addMute($('shareGain'), '我的共享发送')
};
function setGain(key, value) {
    $(key).value = value;
    $(key + 'Value').value = $(key).value + '%';
    syncMute[key]();
}
for (const key of Object.keys(confirmed)) {
    $(key).oninput = () => setGain(key, $(key).value);
    $(key).onchange = () => api.action(key, Number($(key).value) / 100);
}
api.onRejected(key => {
    if (Object.hasOwn(confirmed, key)) setGain(key, confirmed[key]);
    if (key === 'device') api.action('devices');
    if (key === 'devices') {
        deviceFocus = undefined;
        clearDevices();
        $('deviceHelp').hidden = false;
        $('deviceHelp').textContent = '设备读取失败，请重试。';
    }
});
function clearDevices() {
    $('audioDevices').replaceChildren();
    $('videoDevices').replaceChildren();
}
$('refresh').onclick = () => api.action('devices');
api.onDevices(devices => {
    if (!joined) return;
    clearDevices();
    $('deviceHelp').textContent = '请先在会议页授权，再刷新设备。';
    $('deviceHelp').hidden = Object.keys(labels).every(kind => devices.some(d => d.kind === kind && d.label));
    for (const [kind, title] of Object.entries(labels)) {
        const label = element('label', title);
        const select = element('select');
        const found = devices.filter(d => d.kind === kind && d.id);
        select.disabled = !found.length;
        select.add(new Option(found.length ? '选择设备' : '暂无可用设备', ''));
        found.forEach((d, i) => select.add(new Option(d.label || title + (i + 1), d.id, false, d.selected === true)));
        select.onchange = () => select.value && api.action('device', { kind, id:select.value });
        label.append(select);
        $(kind === 'videoinput' ? 'videoDevices' : 'audioDevices').append(label);
    }
    if (deviceFocus && panel === 'settings') {
        ($(deviceFocus).querySelector('select:enabled') || $('refresh')).focus();
        deviceFocus = undefined;
    }
});

let signature = '', localEndpoint;
const names = new Map();
let nextName = 0;
const playback = new Map();
function receiveControl(member, title, type, saved, owner) {
    if (saved?.identity !== member.identity || saved?.owner !== owner) saved = undefined;
    const label = element('label', type);
    const input = element('input');
    input.type = 'range';
    input.min = '0';
    input.max = '100';
    input.dataset.source = member.id;
    input.value = saved?.input.value ?? '100';
    if (saved?.input.dataset.restore) input.dataset.restore = saved.input.dataset.restore;
    input.setAttribute('aria-label', title + ' ' + type);
    const value = element('output');
    label.append(value, input);
    const sync = addMute(input, input.getAttribute('aria-label'));
    function display() {
        value.value = input.value + '%';
        sync();
    }
    display();
    input.oninput = () => {
        display();
        api.action('receive', { id:member.id, identity:member.identity, owner, value:Number(input.value) / 100 });
    };
    playback.set(member.id, { input, display, identity:member.identity, owner });
    return label.parentElement;
}

function renderTracks(data) {
    const members = data.members.filter(m => m.id !== data.self);
    const owners = data.owners || {};
    const ownerOf = id => Object.hasOwn(owners, id) ? owners[id] : undefined;
    for (const member of members) {
        if (ownerOf(member.id)) continue;
        if (members.some(m => !ownerOf(m.id) && m.id !== member.id && m.name === member.name)
            && !names.has(member.identity)) names.set(member.identity, ++nextName);
    }
    function title(id, heading) {
        const member = members.find(m => m.id === id);
        const name = member?.name || '未命名';
        const number = names.get(member?.identity);
        const duplicate = number && members.some(m => !ownerOf(m.id) && m.id !== id && m.name === name);
        const distinction = '同名 ' + number;
        if (heading) {
            const strong = element('strong', name);
            strong.dir = 'auto';
            strong.title = id;
            heading.append(strong);
            if (duplicate) {
                const badge = element('span', distinction, 'tag');
                badge.title = '参会编号 ' + id;
                heading.append(badge);
            }
        }
        return duplicate ? name + '（' + distinction + '）' : name;
    }
    const next = JSON.stringify([data.id, members.map(m => [m.id, m.identity, m.name, m.screen, ownerOf(m.id)])]);
    if (signature !== next) {
        signature = next;
        const focus = document.activeElement;
        const saved = localEndpoint === data.id ? new Map(playback) : new Map();
        playback.clear();
        localEndpoint = data.id;
        $('mix').replaceChildren();
        // Pair only mutually confirmed endpoints, even for identical display names.
        const groups = new Map();
        for (const member of members) {
            const id = ownerOf(member.id) || member.id;
            if (!groups.has(id)) groups.set(id, []);
            groups.get(id).push(member);
        }
        if (!groups.size) $('mix').append(element('p', '暂无其他成员。'));
        for (const [id, tracks] of groups) {
            const item = element('article');
            const heading = element('div', '', 'row');
            title(id, heading);
            heading.prepend(element('span', Array.from(heading.firstChild.textContent)[0], 'avatar'));
            item.append(heading);
            $('mix').append(item);
            for (const member of tracks.sort((a,b) => Number(b.id === id) - Number(a.id === id))) {
                const type = ownerOf(member.id) ? '共享声' : member.screen ? '合并音频' : '人声';
                item.append(receiveControl(member, title(id), type, saved.get(member.id), id));
                const { input } = playback.get(member.id);
                if (focus?.dataset.source === member.id) input.focus({ preventScroll:true });
                if (!member.screen) continue;
                for (const [key, text, glyph] of [['watch','查看','screenshare'],['detach','独立窗口','pip'],['pop','画中画']]) {
                    const button = element('button', text);
                    if (glyph) icon(button, glyph);
                    button.dataset.command = key;
                    button.setAttribute('aria-label', title(id) + ' ' + text);
                    button.onclick = () => {
                        if (innerWidth < 850) showPanel(null);
                        api.action(key, {id:member.id, identity:member.identity, owner:id, name:title(id)});
                    };
                    item.append(button);
                }
            }
        }
    }
    // Newer bridges report the chosen local level (not the ducked element
    // volume). An old bridge omits receive, so keep that slider's local value.
    for (const { id, receive } of members) {
        if (!Number.isFinite(receive) || receive < 0 || receive > 1) continue;
        const { input, display } = playback.get(id);
        if (!input.matches(':active') && Number(input.value) !== Math.round(receive * 100)) {
            input.value = Math.round(receive * 100);
            display();
        }
    }
    const format = (n, unit) => Number.isFinite(n) ? n + unit : '—';
    $('transport').hidden = !['JVB','P2P'].includes(data.transport);
    $('transport').textContent = data.transport === 'P2P' ? '点对点 P2P' : data.transport === 'JVB' ? '会议桥 JVB' : '';
    const sources = (data.stats || []).filter(s => members.some(m => m.id === s.id));
    $('stats').replaceChildren(...sources.map(s => {
        const kind = { desktop:'屏幕', audio:'声音', camera:'摄像头', video:'视频' }[s.type] || '媒体';
        const owner = ownerOf(s.id);
        const heading = element('div', '', 'row');
        title(owner || s.id, heading);
        const tag = element('span', owner && s.type === 'audio' ? '共享声音' : kind, 'tag');
        if (s.source) tag.title = '来源 ' + s.source;
        heading.append(tag);
        const line = element('article');
        const fields = element('dl');
        const add = (label, value) => fields.append(element('dt', label), element('dd', value));
        if (s.type !== 'audio') {
            add('分辨率', Number.isFinite(s.width) && Number.isFinite(s.height) && s.width > 0 && s.height > 0 ? s.width + ' × ' + s.height : '—');
            add('帧率', format(s.fps, ' fps'));
        }
        add('接收码率', format(s.kbps, ' kbps'));
        add('累计丢包', format(s.lost, ''));
        add('连接往返', format(s.rtt, ' ms'));
        line.append(heading, fields);
        return line;
    }));
    if (!$('stats').childElementCount) $('stats').textContent = '等待接收数据';
}

// Only a negotiated sender can indicate outbound media. A running capture,
// an open guest or an attached audio track alone says nothing about delivery.
function guestStatus(data) {
    const captured = data.shareCapturing === true || Boolean(data.primaryScreen);
    const audio = data.shareAudio === true;
    const blocked = data.shareAudioBlocked === true && Boolean(audio || data.captureError);
    const videoSending = captured && data.screenSender === true;
    const audioSending = audio && !blocked && data.shareAudioSender === true;
    function direction(sender, hasSource) {
        if (!hasSource) return '未采集';
        if (sender === true) return '已启用发送';
        return sender === false ? '仅本机采集，未发送' : '已采集，发送状态未知';
    }
    const screenText = direction(data.screenSender, captured);
    const audioText = blocked ? '已阻止发送' : direction(data.shareAudioSender, audio);
    $('share').classList.toggle('live', videoSending || audioSending);
    $('share').classList.toggle('pending', Boolean((mode || pendingScreen) && !videoSending && !audioSending));
    $('senders').hidden = !(captured || audio || blocked);
    $('screenState').textContent = screenText;
    $('audioState').textContent = audioText;
    $('audioState').hidden = $('audioState').previousElementSibling.hidden = !(audio || blocked || data.audioTarget);
    soundStatus(data,audioSending,audioText);
    $('screenState').className = videoSending ? 'enabled' : captured ? 'warning' : '';
    $('audioState').className = audioSending ? 'enabled' : blocked || audio ? 'warning' : '';
    $('senderHint').hidden = !blocked && !videoSending && !audioSending;
    $('senderHint').textContent = blocked ? '会议禁止发送共享声音。' : '请让接收方确认实际效果。';
    $('mode').textContent = data.primaryScreen ? '主会议' : data.shareMode || '';
    $('guestState').textContent = data.primaryScreen?.label || data.message || '';
    const screen = data.primaryScreen || data.capture?.screen;
    const target = screen?.target;
    const rate = target?.kbps ? data.bitrateConfigured ? '，视频上限已应用' : '，视频上限未确认' : '';
    $('qualityStatus').hidden = !target;
    $('qualityStatus').textContent = target ? '目标 ' + target.width + ' × ' + target.height
        + '，每秒 ' + target.fps + ' 帧' + rate : '';
    $('captureError').hidden = !data.captureError;
    $('captureError').textContent = data.captureError || '';
    const canAdjust = audio && !blocked && data.shareGainAvailable === true;
    $('shareLevel').parentElement.hidden = $('shareLevel').hidden = !data.sharing || !(audio || blocked);
    $('shareGain').disabled = !data.sharing || !canAdjust;
    const reason = blocked ? $('senderHint').textContent
        : !canAdjust ? '共享音轨暂不支持调节。' : !audioSending ? audioText + '。' : '';
    $('shareHint').hidden = $('shareLevel').hidden || !reason;
    $('shareHint').textContent = reason;
    if (captured && audio && audioText === screenText) return '画面和声音' + audioText;
    if (captured || audio) return [captured && '画面' + screenText, audio && '声音' + audioText].filter(Boolean).join('，');
}

function controls(data) {
    for (const key of ['mic','camera','audioMenu','videoMenu','native','share','mixer','people','chat','settings','metrics','launch']) {
        $(key).disabled = !joined;
    }
    for (const [key, label, on, off] of [['mic','麦克风','mic','mic-slash'],['camera','摄像头','video','video-off']]) {
        const enabled = joined && Boolean(data[key]);
        $(key).setAttribute('aria-pressed', String(enabled));
        icon($(key), enabled ? on : off, (enabled ? '关闭' : '开启') + label);
    }
    $('phase').classList.toggle('online', joined);
    $('phase').textContent = joined ? '已入会' : wasOnline ? '已断开' : '等待入会';
    $('retry').hidden = joined;
    $('help').hidden = joined || wasOnline;
    const next = data.sharing ? 'guest' : data.primaryScreen ? 'primary' : '';
    pendingScreen = Boolean(data.primaryPending);
    if (!joined || (mode && !next && !pendingScreen && !data.captureError)) resetShare();
    if (mode !== next) changing = false;
    mode = next;
    if (mode) $('independent').checked = mode === 'guest';
    capability = data.systemAudioCapability || {};
    for (const option of $('source').options) {
        if (capability.portal && option.value==='video') option.textContent = '由系统选择';
        if (capability.portal && option.value==='both') option.textContent = '系统所选画面和系统声音';
        option.disabled = ['audio','both'].includes(option.value) && !capability.available;
    }
    $('stop').hidden = !data.sharing;
    $('stopPrimary').hidden = !data.primaryScreen && !pendingScreen;
    $('stopPrimary').lastChild.textContent = pendingScreen ? '取消选屏' : '停止共享';
    const outbound = guestStatus(data);
    shareForm();
    $('gain').disabled = !data.mic || data.micGainAvailable === false;
    $('gainHint').hidden = !$('gain').disabled;
    $('gainHint').textContent = data.mic ? '音轨未就绪或当前音效不支持调节。' : '开启麦克风后可调节。';
    updateKeys(data.keys);
    $('connection').hidden = joined;
    $('connection').textContent = wasOnline ? '连接已中断，可尝试重新连接。' : '请先在会议页登录或申请加入。';
    if (!joined) {
        clearDevices();
        $('stats').replaceChildren();
        $('transport').hidden = true;
        $('mix').replaceChildren();
        playback.clear();
        signature = '';
        names.clear();
        nextName = 0;
        $('diagnostic').open = false;
    }
    for (const [key, gain] of [['gain', data.micGain], ['shareGain', data.guestGain]]) {
        if (!joined || (key === 'shareGain' && !data.sharing)) {
            confirmed[key] = 100;
            delete $(key).dataset.restore;
        } else if (Number.isFinite(gain)) confirmed[key] = Math.round(gain * 100);
        if (!joined || !$(key).matches(':active')) setGain(key, confirmed[key]);
    }
    return outbound;
}

let feedbackUntil = 0;
function status(text) {
    if ($('status').textContent === text) return;
    $('status').title = $('status').textContent = text;
}
api.onState((inCall, text) => {
    const entering = !active && inCall;
    active = inCall;
    $('lobby').hidden = active;
    $('call').hidden = $('summary').hidden = !active;
    $('prepare').hidden = active;
    $('back').hidden = true;
    document.body.classList.toggle('active', active);
    if (!active || entering) {
        clearTimeout(staleTimer);
        snapshot = {};
        overTitle = usingTitle = titleVisible = false;
        $('titlebar').inert = full && active;
        revealTitle();
        stale = hover = held = native = false;
        popup = focus = undefined;
        for (const key of anchors) $(key).ariaExpanded = 'false';
        feedbackUntil = 0;
        joined = wasOnline = false;
        pin(false);
        controls({});
        showPanel(null, false);
        window.scrollTo(0, 0);
    }
    if (!active) {
        status('');
        const left = text === '会议窗口已关闭';
        message(left ? '你已离开会议' : text, left);
        $('url').focus();
        return;
    }
    if (/失败|不可用|无法|已复制|请打开|请检查/.test(text)) feedbackUntil = performance.now() + 4000;
    status(entering && !feedbackUntil ? '请在会议页登录或以访客身份加入。' : text);
});
api.onMedia(data => {
    if (!active) return;
    snapshot = data;
    stale = false;
    clearTimeout(staleTimer);
    staleTimer = setTimeout(() => { stale = true; layout(); },5000);
    if (!data.joined) native = false;
    if (!data.meetingStats?.guest) guestSelected = false;
    const sharedBefore = !$('stop').hidden;
    const changed = joined !== data.joined || sharedBefore !== Boolean(data.sharing)
        || !$('stopPrimary').hidden !== Boolean(data.primaryScreen);
    if (data.joined && !joined) {
        if (data.recent) {
            const others = savedRooms().filter(r => r.href !== data.recent.href);
            localStorage.rooms = JSON.stringify([data.recent, ...others].slice(0, 6));
            recent();
        }
    }
    const entering = data.joined && !joined;
    joined = data.joined;
    if (entering) applyPreferences();
    wasOnline ||= joined;
    if (data.room) $('site').textContent = data.room;
    const outbound = controls(data);
    if (changed) {
        feedbackUntil = 0;
        if (panel && ($(panel).disabled || $(panel).hidden || (panel === 'sound' && !joined))) showPanel(null);
        wake();
    }
    if (joined) renderTracks(data);
    let text = data.message || (joined ? '' : wasOnline ? '可在网页重新加入。' : '请在会议页登录或以访客身份加入。');
    if (data.sharing && outbound) text = outbound;
    if (panel === 'share' && (data.sharing || text === data.captureError)) text = '';
    if (data.primaryScreen) text = panel === 'share' ? '' : outbound;
    else if (data.desktop) text = '请在会议页停止共享。' + (data.sharing ? text : '');
    if (performance.now() >= feedbackUntil) status(text);
    layout();
});
