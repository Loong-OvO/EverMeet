'use strict';
const $ = id => document.getElementById(id);
const api = window.meeting;
const form = document.querySelector('form');
let active = false, audio, camera, context, animation, joined = false;
const labels = { audioinput: '麦克风', videoinput: '摄像头', audiooutput: '扬声器' };
const errorText = err => ({
    NotAllowedError: '权限已拒绝，请检查系统授权后重试。',
    NotReadableError: '设备忙，请关闭占用设备的应用再试。',
    NotFoundError: '找不到设备，请连接后重试。',
    OverconstrainedError: '设备已更换，请重新选择。'
}[err.name] || '设备不可用，请刷新设备或检查驱动。');

async function enumerate() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    for (const [kind, label] of Object.entries(labels)) {
        const select = $(kind);
        const previous = select.value;
        const found = devices.filter(d => d.kind === kind && d.deviceId && d.deviceId !== 'default');
        select.replaceChildren(new Option('系统默认', ''), ...found.map((d,i) => new Option(d.label || label + (i+1), d.deviceId)));
        if (found.some(d => d.deviceId === previous)) select.value = previous;
    }
}
function release(kind) {
    if (kind === 'audio') {
        cancelAnimationFrame(animation);
        audio?.getTracks().forEach(t => t.stop());
        audio = undefined;
        context?.close();
        context = undefined;
        $('level').value = 0;
        $('micTest').textContent = '测试麦克风';
    } else {
        camera?.getTracks().forEach(t => t.stop());
        camera = $('preview').srcObject = null;
        $('camTest').textContent = '预览摄像头';
    }
}
async function testDevice(kind) {
    const button = $(kind === 'audio' ? 'micTest' : 'camTest');
    const id = $(kind + 'input').value;
    button.disabled = true;
    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            [kind]: { ...(id && {deviceId:{exact:id}}), ...(kind === 'audio' && {echoCancellation:true,noiseSuppression:true}) }
        });
        if (active) return stream.getTracks().forEach(t => t.stop());
        stream.getTracks()[0].onended = () => { release(kind); $('check').textContent = '设备已断开，请重新选择。'; };
        if (kind === 'audio') {
            audio = stream;
            context = new AudioContext();
            const analyser = context.createAnalyser();
            context.createMediaStreamSource(audio).connect(analyser);
            const values = new Float32Array(512);
            function meter() {
                analyser.getFloatTimeDomainData(values);
                $('level').value = Math.min(1, Math.max(...values.map(Math.abs)) * 3);
                animation = requestAnimationFrame(meter);
            }
            meter();
            button.textContent = '停止测试';
        } else {
            camera = $('preview').srcObject = stream;
            button.textContent = '关闭预览';
        }
        $('check').textContent = '检查中 · 仅在本机预览';
        await enumerate();
    } catch (err) { release(kind); $('check').textContent = errorText(err); }
    finally { button.disabled = false; }
}
$('micTest').onclick = () => audio ? release('audio') : testDevice('audio');
$('camTest').onclick = () => camera ? release('video') : testDevice('video');
for (const kind of ['audio','video']) $(kind+'input').onchange = () => {
    if (kind === 'audio' ? audio : camera) { release(kind); testDevice(kind); }
};
$('listen').onclick = async () => {
    const ctx = new AudioContext();
    try {
        if ($('audiooutput').value) await ctx.setSinkId($('audiooutput').value);
        const tone = ctx.createOscillator(), gain = ctx.createGain();
        gain.gain.value = .04;
        tone.connect(gain).connect(ctx.destination);
        tone.start();
        tone.stop(ctx.currentTime + .55);
        tone.onended = () => ctx.close();
    } catch (err) { ctx.close(); $('check').textContent = errorText(err); }
};
navigator.mediaDevices.ondevicechange = () => enumerate().catch(() => {});
enumerate().catch(() => { $('check').textContent = '设备列表暂不可用'; });
function recent() {
    const saved = JSON.parse(localStorage.rooms || '[]');
    $('recent').replaceChildren();
    $('clear').disabled = !saved.length;
    if (!saved.length) $('recent').textContent = '尚未记住房间';
    for (const { href, name } of saved) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = decodeURIComponent(new URL(href).pathname.slice(1));
        const site = document.createElement('small');
        site.textContent = new URL(href).origin;
        button.append(site);
        button.onclick = () => {
            $('url').value = href; $('name').value = name; $('url').oninput(); $('name').focus();
        };
        $('recent').append(button);
    }
}
$('clear').onclick = () => { localStorage.removeItem('rooms'); recent(); };
recent();
$('url').oninput = () => {
    try {
        const u = new URL($('url').value);
        if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) throw Error();
        $('origin').textContent = '即将访问  ' + u.origin;
    } catch { $('origin').textContent = '需要 HTTPS 房间地址，请去掉凭据和参数'; }
};
form.onsubmit = event => {
    event.preventDefault();
    release('audio'); release('video');
    api.open($('url').value, $('name').value, {
        remember: $('remember').checked,
        devices: Object.fromEntries(Object.keys(labels).map(key => [key,$(key).selectedOptions[0]?.value ? $(key).selectedOptions[0].text : '']))
    });
};
function layout() {
    if (active) api.layout(Math.ceil(document.querySelector('nav').getBoundingClientRect().bottom)+8, !$('drawer').hidden);
}
new ResizeObserver(layout).observe(document.querySelector('nav'));
window.onresize = layout;
$('tools').onclick = () => {
    $('drawer').hidden = !$('drawer').hidden;
    $('tools').setAttribute('aria-expanded', String(!$('drawer').hidden));
    layout();
};
for (const key of ['mic','camera','people','chat','invite','retry']) $(key).onclick = () => api.action(key);
$('share').onclick = () => api.share({});
$('stop').onclick = api.stop;
$('leave').onclick = api.leave;
api.onState((inCall, message) => {
    active = inCall;
    $('lobby').hidden = active;
    $('call').hidden = !active;
    document.body.classList.toggle('active', active);
    $('status').textContent = message;
    if (!active) {
        joined = false;
        $('mix').replaceChildren();
        $('drawer').hidden = true;
        $('tools').setAttribute('aria-expanded','false');
        $('url').focus();
    }
    layout();
});
api.onMedia(data => {
    if (!active) return;
    $('roomName').textContent = data.room;
    $('connection').textContent = data.joined ? '在线 · ' + data.members.length + ' 位远端成员' : '等待入会或网络恢复';
    $('status').textContent = data.message;
    for (const [key,label] of [['mic','麦克风'],['camera','摄像头']]) {
        $(key).disabled = !data.joined;
        $(key).textContent = label + (data.joined ? data[key] ? '已开' : '已关' : '待入会');
        $(key).setAttribute('aria-pressed',String(Boolean(data[key])));
    }
    $('share').disabled = $('people').disabled = $('chat').disabled = !data.joined;
    $('stop').hidden = !data.sharing;
    if (data.joined && !joined && data.recent) {
        localStorage.rooms = JSON.stringify([data.recent,...JSON.parse(localStorage.rooms || '[]').filter(r => r.href !== data.recent.href)].slice(0,6));
        recent();
    }
    joined = data.joined;
    renderMedia(data);
});
function renderMedia(data) {
    $('mix').replaceChildren(...data.members.map(person => {
        const line = document.createElement('article');
        line.textContent = person.name;
        return line;
    }));
}
$('refresh').onclick = () => api.action('devices');
api.onDevices(devices => {
    $('devices').replaceChildren();
    for (const [kind,title] of Object.entries(labels)) {
        const label = document.createElement('label'), select = document.createElement('select');
        label.textContent = title;
        select.add(new Option('选择设备',''));
        for (const d of devices.filter(d => d.kind === kind && d.id)) select.add(new Option(d.label || title, d.id));
        select.onchange = () => select.value && api.action('device',{kind,id:select.value});
        label.append(select); $('devices').append(label);
    }
});
