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
    if ($('drawer').hidden) $('tools').focus();
    $('tools').setAttribute('aria-expanded', String(!$('drawer').hidden));
    layout();
};
for (const key of ['mic','camera','people','chat','invite','retry']) $(key).onclick = () => api.action(key);
$('quality').onchange = () => { $('custom').hidden = $('quality').value !== 'custom'; };
$('share').onclick = () => {
    if ($('drawer').hidden) $('tools').click();
    $('quality').closest('details').open = true;
    $('quality').focus();
};
$('launch').onclick = () => {
    api.share({mode:$('quality').value,width:$('width').value,height:$('height').value,
        fps:$('fps').value,tone:$('tone').checked});
    $('tone').checked = false;
};
for (const key of ['gain','shareGain']) {
    $(key).oninput = () => { $(key+'Value').value = $(key).value+'%'; };
    $(key).onchange = () => api.action(key, Number($(key).value)/100);
}
$('duck').checked = localStorage.duck === 'true';
$('duck').onchange = () => {
    localStorage.duck = String($('duck').checked);
    api.action('duck',$('duck').checked);
};
$('stop').onclick = api.stop;
$('leave').onclick = api.leave;
api.onState((inCall, message) => {
    active = inCall;
    window.scrollTo(0,0);
    $('lobby').hidden = active;
    $('call').hidden = !active;
    document.body.classList.toggle('active', active);
    $('status').textContent = message;
    if (!active) {
        joined = false;
        signature = '';
        $('stats').replaceChildren();
        $('roomName').textContent = '';
        for (const key of ['mic','camera','people','chat','share']) $(key).disabled = true;
        $('stop').hidden = true;
        $('devices').replaceChildren();
        $('tone').checked = false;
        $('gain').value = $('shareGain').value = 100;
        $('gain').oninput(); $('shareGain').oninput();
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
    $('roomName').title = data.room;
    $('connection').textContent = data.joined ? '在线 · ' + data.members.length + ' 位远端成员' : '等待入会或网络恢复';
    $('status').textContent = data.message;
    if (!data.joined) {
        $('devices').replaceChildren();
        $('stats').replaceChildren();
    }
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
const confirmed = { gain:100,shareGain:100 };
api.onRejected(key => {
    if (key === 'gain' || key === 'shareGain') {
        $(key).value = confirmed[key]; $(key).oninput();
    }
});
let signature = '';
function renderMedia(data) {
    $('launch').textContent = data.sharing ? '返回共享访客' : '打开共享访客';
    $('launch').disabled = !data.joined;
    $('shareLevel').hidden = !data.shareAudio;
    $('gain').disabled = !data.mic;
    if (!data.sharing) confirmed.shareGain = 100;
    if (Number.isFinite(data.micGain)) confirmed.gain = Math.round(data.micGain * 100);
    if (Number.isFinite(data.guestGain)) confirmed.shareGain = Math.round(data.guestGain * 100);
    for (const kind of ['gain','shareGain']) {
        if (document.activeElement !== $(kind) && $(kind).value !== String(confirmed[kind])) {
            $(kind).value = confirmed[kind]; $(kind).oninput();
        }
    }
    $('shortcuts').textContent = data.keys || '';
    if (data.joined && $('duck').checked) api.action('duck',true);
    const members = data.members.filter(p => p.id !== data.self);
    const owners = data.owners || {};
    function title(id) {
        const person = members.find(m => m.id === id);
        return (person?.name || '未命名') + ' · ' + String(id).slice(-6);
    }
    const next = JSON.stringify([members,owners,data.id]);
    if (signature !== next) {
        signature = next;
        const saved = new Map([...$('mix').querySelectorAll('input')].map(el => [el.dataset.source,el.value]));
        $('mix').replaceChildren();
        for (const member of members) {
            const owner = Object.hasOwn(owners,member.id) ? owners[member.id] : '';
            const item = document.createElement('article');
            item.textContent = title(owner || member.id) + (owner ? ' 的共享' : '');
            if (owner) {
                const source = document.createElement('small');
                source.textContent = '来源 · ' + String(member.id).slice(-6);
                item.append(source);
            }
            const label = document.createElement('label');
            label.textContent = owner ? '共享声' : member.screen ? '未绑定 · 合并音频' : '人声';
            const input = document.createElement('input');
            input.type = 'range'; input.min = '0'; input.max = '100';
            input.dataset.source = member.id;
            input.value = saved.get(member.id) ?? '100';
            const value = document.createElement('output');
            value.value = input.value+'%';
            input.oninput = () => {
                value.value = input.value+'%';
                api.action('receive',{id:member.id,value:Number(input.value)/100});
            };
            label.append(' ',value,input);
            item.append(label);
            if (member.screen) {
                for (const [key,text] of [['watch','查看与缩放'],['pop','画中画']]) {
                    const button = document.createElement('button');
                    button.textContent = text;
                    button.onclick = () => api.action(key,member.id);
                    item.append(button);
                }
            }
            $('mix').append(item);
        }
    }
    const format = (n,unit) => Number.isFinite(n) ? n+unit : '—';
    $('stats').replaceChildren(...(data.stats || []).map(s => {
        const line = document.createElement('article');
        const kind = {desktop:'屏幕',audio:'声音',camera:'摄像头',video:'视频'}[s.type] || '媒体';
        line.textContent = title(s.id)+' / '+kind;
        const info = document.createElement('small');
        info.textContent = [s.width && s.height ? s.width+' × '+s.height : '',format(s.fps,' fps'),
            format(s.kbps,' kbps'),'累计丢包 '+format(s.lost,''),'连接往返 '+format(s.rtt,' ms')].filter(Boolean).join(' · ');
        line.append(info);
        return line;
    }));
    if (!$('stats').childElementCount) $('stats').textContent = '等待接收数据';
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

$('platform').textContent = navigator.platform.startsWith('Win')
    ? 'Windows · 未验证 WASAPI 进程树排除，系统回环已禁用。切换输出后须重新测量。'
    : 'Linux · 仅在专用 PipeWire 路由中验证。缺少会议播放隔离证据，系统回环已禁用。';

window.addEventListener('keydown',event => {
    if (event.key === 'Escape' && active && !$('drawer').hidden && !event.defaultPrevented) {
        $('tools').click();
    }
});
