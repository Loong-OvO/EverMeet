// Child of capture-pipewire.cjs --client. Use the real application host and
// native PipeWire adapter. The meeting itself stays in a local HTTPS fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { spawn, execFileSync } = require('node:child_process');
const { app, dialog, BrowserWindow, session } = require('electron');
const fixture = require('./capture-fixture.cjs');
const inspect = require('../app/isolation.js');
const root = path.resolve(__dirname,'../out');
const dir = process.env.PIPEWIRE_RUNTIME_DIR;
if (process.platform !== 'linux' || !dir?.startsWith(root+'/pw-') || dir !== process.env.HOME
    || process.env.DISPLAY || process.env.WAYLAND_DISPLAY || app.commandLine.getSwitchValue('ozone-platform') !== 'headless'
    || !app.commandLine.hasSwitch('use-fake-device-for-media-stream')) throw Error('private graph required');

const graph = () => JSON.parse(execFileSync('/usr/bin/pw-dump',['--remote=pipewire-0'],{encoding:'utf8'}));
assert.deepEqual(graph().filter(item => item.info?.props?.['media.class'] === 'Audio/Sink')
    .map(item=>item.info.props['node.name']), ['auto_null']);
const pilots = [0,1].map(() => {
    const child = spawn('/usr/bin/pw-cat',['-p','--raw','--channels=2','--rate=48000','--format=s16','-']);
    const block = Buffer.alloc(4800*4);
    for (let i=0;i<4800;i++) {
        const sample = Math.round(4000*Math.sin(i*2*Math.PI*1370/48000));
        block.writeInt16LE(sample,i*4);
        block.writeInt16LE(sample,i*4+2);
    }
    child.stdin.on('error',()=>{});
    function write() {
        while (!child.stdin.destroyed && child.stdin.write(block)) { /* fill pipe */ }
        if (!child.stdin.destroyed) child.stdin.once('drain',write);
    }
    write();
    return child;
});
app.commandLine.appendSwitch('host-resolver-rules','MAP meet.invalid ~NOTFOUND');
let panel, main, guest, openingViewer = false, approvals = 0;
dialog.showMessageBox = async (_win,options) => {
    assert.match(options.message,/meet.invalid 请求共享系统声音/);
    assert.equal(options.defaultId,0);
    approvals++;
    return {response:approvals === 1 ? 1 : 0};
};
app.on('web-contents-created',(_,page) => {
    if (!panel) {
        panel = page;
        panel.once('did-finish-load', () => test().then(() => exit(0),e=>{console.error(e); exit(1);}));
    } else {
        if (openingViewer || (main && page.session === session.fromPartition('meeting-controls-' + main.id))) return;
        require('./interaction.cjs').intercept(page,Boolean(main));
        if (!main) main = page;
        else guest = page;
    }
});
function exit(code) {
    for (const pilot of pilots) pilot.kill();
    app.exit(code);
}
async function test() {
    const js = code => panel.executeJavaScript(code,true);
    async function wait(check,what) {
        for (let i=0;i<80;i++) {
            if (await check()) return;
            await delay(100);
        }
        throw Error('timeout ' + what + ' ' + await js('window.info?.message'));
    }
    const win = BrowserWindow.fromWebContents(panel);
    async function click(id) {
        const target = await require('./interaction.cjs').buttonTarget(win,id);
        target.focus();
        const [x,y] = await target.executeJavaScript(`(() => {
            const el = document.getElementById('${id}');
            el.scrollIntoView({block:'nearest'});
            const rect = el.getBoundingClientRect();
            const x = Math.floor(rect.x + rect.width/2), y = Math.floor(rect.y + rect.height/2);
            if (el.disabled || !el.contains(document.elementFromPoint(x,y))) throw Error('inaccessible ${id}');
            return [x,y];
        })()`);
        for (const type of ['mouseMove','mouseDown','mouseUp']) target.sendInputEvent({type,x,y,button:'left',clickCount:1});
        await delay(300);
    }
    async function selectMode(keyCode) {
        await js("document.getElementById('source').focus()");
        for (const type of ['keyDown','keyUp']) panel.sendInputEvent({ type, keyCode });
        await delay(150);
    }
    await js(`meeting.onMedia(d=>{window.info=d});
        document.getElementById('url').value = 'https://meet.invalid/Offline';
        document.getElementById('name').value = '离线测试'`);
    await click('classic');
    await click('joinNow');
    await click('trustNow');
    await wait(()=>main && !main.isLoading() && main.executeJavaScript('typeof enter === "function"'),'main fixture');
    await main.executeJavaScript('window.enter()');
    await wait(()=>js('window.info?.joined'),'main');
    win.unmaximize();
    win.setContentSize(1060,835);
    await delay(400);
    await click('share');
    await selectMode('Down');
    assert.equal(await js("document.getElementById('source').value"),'audio');
    await click('shareSound');
    await click('soundCustom');
    await click('audioRate');
    const top = await js("document.querySelector('#resetSound').getBoundingClientRect().top");
    await click('resetSound');
    assert.equal(await js("document.querySelector('#soundAuto').checked"),true);
    await click('soundCustom');
    assert.equal(await js("document.querySelector('#resetSound').getBoundingClientRect().top"),top);
    await click('soundHifi');
    await click('previous');
    assert.ok(!guest && approvals === 0);
    assert.equal(await js("document.getElementById('source').value"),'audio');
    await click('launch');
    await wait(()=>guest && !guest.isLoading() && guest.getURL().includes('meet.invalid'),'guest');
    assert.ok(!guest.getURL().includes('startSilent'));
    assert.ok(guest.getURL().includes('disableInitialGUM=true'));
    assert.ok(guest.isAudioMuted());
    assert.ok(await guest.executeJavaScript("navigator.mediaDevices.getUserMedia({audio:true,video:true}).then(()=>false,()=>true)"));
    assert.notEqual(main.session,guest.session);
    await guest.executeJavaScript(`(() => {
        const original = APP.conference;
        (${fixture.toString()})();
        Object.assign(original._room,APP.conference._room);
        APP.conference = original;
        window.present = true;
    })()`);
    await main.executeJavaScript('window.present=true');
    await wait(()=>guest.executeJavaScript('!!window.link'),'binding');
    assert.equal(approvals,0);
    const a = await main.executeJavaScript('window.link');
    const b = await guest.executeJavaScript('window.link');
    await main.executeJavaScript('window.partner='+JSON.stringify(b));
    await guest.executeJavaScript('window.partner='+JSON.stringify(a));
    await wait(()=>js('window.info?.capture?.systemAudio'),'system');
    assert.equal(approvals,1);
    assert.equal(await js('info.capture.video'),false);
    assert.equal(await js('info.shareCapturing'),false);
    await wait(()=>js('info.shareAudioSender === true && info.shareGainAvailable === true'),'sender');
    assert.equal(await js('info.shareAudioBlocked'),false);
    assert.equal(await js('info.screenSender'),false);
    assert.equal(await js("document.getElementById('screenState').innerText"),'未采集');
    assert.equal(await js("document.getElementById('audioState').innerText"),'已启用发送');
    await wait(()=>js('info.audioOutput?.kbps > 0 && info.audioOutput.cap === 160000'),'actual audio rate');
    assert.deepEqual(await js('info.audioTarget'),{preset:'hifi',stereo:true,kbps:160});
    assert.equal(await js('info.audioOutput.stereo'),false);
    assert.match(await js("document.getElementById('soundLimit').innerText"),/单声道/);
    console.log('HOST_SENDER_OK',await js('info.audioOutput'));
    await wait(()=>guest.executeJavaScript('energy()'),'WebRTC');
    openingViewer = true;
    await js(`(() => {
        const {id,identity,name}=info.members.find(m=>m.id==='screen-1');
        meeting.action('detach',{id,identity,name,owner:info.owners[id] || id});
    })()`);
    let viewer;
    await wait(()=>{
        viewer = BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/viewer.html'));
        return viewer?.webContents.executeJavaScript("!!document.querySelector('canvas:not([hidden])')");
    },'muted viewer');
    openingViewer = false;
    assert.ok(viewer.webContents.isAudioMuted());
    const nodes = graph();
    assert.equal(nodes.filter(item=>item.info?.props?.['node.name']?.startsWith('plus-')).length,1);
    for (const pilot of pilots) {
        const owner = nodes.find(item => item.info?.props?.['pipewire.sec.pid'] === pilot.pid);
        assert.ok(nodes.some(n=>n.info?.state === 'running' && n.info.props['client.id'] === owner.id));
    }
    const result = await guest.executeJavaScript(`(async () => {
        const reader = new MediaStreamTrackProcessor({track:local.getTrack()}).readable.getReader();
        const channels = [[],[]];
        while (channels[0].length < 72000) {
            const {value} = await reader.read();
            for (let i=0;i<2;i++) {
                const samples = new Float32Array(value.numberOfFrames);
                value.copyTo(samples,{planeIndex:i,format:'f32-planar'});
                channels[i].push(...samples);
            }
            value.close();
        }
        reader.releaseLock();
        return (${inspect.toString()})(...channels,48000);
    })()`);
    assert.equal(result.result,'clear');
    viewer.close();
    await wait(()=>viewer.isDestroyed(),'viewer closed');
    assert.ok(!main.isDestroyed() && !guest.isDestroyed() && await js('info.capture.systemAudio'));
    console.log('VIEWER_EXCLUSION_OK',result);
    const shot = await require('./interaction.cjs').captureApp(win,main);
    assert.ok(shot.getSize().width >= 800);
    const output = process.env.JITSI_PLUS_UI_SHOTS || root;
    fs.mkdirSync(output,{recursive:true});
    fs.writeFileSync(path.join(output,'capture-offline.png'),shot.toPNG());
    await js("meeting.action('shareGain',.4)");
    await wait(()=>js('Math.abs(info.guestGain-.4)<.02'),'gain');
    const first = guest;
    await guest.executeJavaScript('window.startTrack=local.getTrack();void 0');
    await click('settings');
    await click('sound');
    await click('soundBalanced');
    await wait(()=>js('info.audioOutput?.cap===160000 && info.audioTarget.preset==="hifi"'),'frozen target');
    await delay(1100);
    fs.writeFileSync(path.join(output,'sound-live.png'),(await require('./interaction.cjs').captureApp(win,main)).toPNG());
    assert.ok(await js("document.querySelector('#tone').disabled && document.querySelector('#soundStatus').innerText.includes('当前发送')"));
    assert.match(await js("document.querySelector('#soundRate').innerText"),/^\d+ kbps$/);
    win.setContentSize(400,490);
    await delay(450);
    fs.writeFileSync(path.join(output,'sound-live-narrow.png'),(await require('./interaction.cjs').captureApp(win,main)).toPNG());
    win.setContentSize(1060,835);
    await delay(450);
    await click('previous');
    assert.equal(await js("document.activeElement.id"),'sound');
    await click('share');
    assert.equal(await js("document.querySelector('#shareSoundName').innerText"),'高保真');
    await click('reselect');
    await selectMode('End');
    assert.equal(await js("document.querySelector('#shareSoundName').innerText"),'均衡');
    await click('shareSound');
    await click('previous');
    assert.equal(await js("document.getElementById('source').value"),'both');
    assert.ok(await js("!document.getElementById('restart').hidden && Math.abs(info.guestGain-.4)<.02"));
    assert.equal(first,guest);
    assert.equal(approvals,1);
    assert.ok(await guest.executeJavaScript("startTrack===local.getTrack() && startTrack.readyState==='live'"));
    console.log('SOUND_ACTIVE_OK');
    await selectMode('Home');
    assert.equal(await js("document.getElementById('source').value"),'video');
    await click('launch');
    await wait(()=>first.isDestroyed() && guest !== first && !guest.isLoading(),'reselect');
    assert.ok(guest.getURL().includes('startSilent=true'));
    assert.equal(graph().filter(item=>item.info?.props?.['node.name']?.startsWith('plus-')).length,0);
    assert.ok(pilots.every(child=>child.exitCode === null));
    await js('meeting.stop()');
    await wait(()=>guest.isDestroyed(),'stop');
    assert.ok(!main.isDestroyed());
    // A second authorization cannot reuse the first grant. A blocked sender
    // must close without requesting a grant or subscribing to any playback.
    for (const blocked of [false,true]) {
        await wait(()=>js('!info.sharing'),'unbound');
        await selectMode('Down');
        await click('launch');
        await wait(()=>!guest.isDestroyed() && !guest.isLoading() && guest.executeJavaScript('typeof plusShare === "function"'),'new guest');
        const params = new URLSearchParams(new URL(guest.getURL()).hash.slice(1));
        assert.deepEqual(JSON.parse(params.get('config.audioQuality')),{stereo:false});
        await guest.executeJavaScript('window.present=true;APP.conference._room.options={config:{startSilent:'+blocked+'}}');
        await wait(()=>guest.executeJavaScript('!!window.link'),'new binding');
        const guestProperty = await guest.executeJavaScript('window.link');
        const ownerProperty = await main.executeJavaScript('window.link');
        assert.notEqual(guestProperty,b);
        await main.executeJavaScript('window.partner='+JSON.stringify(guestProperty));
        await guest.executeJavaScript('window.partner='+JSON.stringify(ownerProperty));
        await wait(()=>guest.isDestroyed(),'denied guest');
        await wait(()=>js('!info.sharing && !!info.captureError'),'denied notice');
        assert.match(await js('info.captureError'),blocked ? /禁用/ : /取消/);
        assert.equal(approvals,2);
        await click('shareSound');
        assert.match(await js("document.querySelector('#soundReason').innerText"),blocked ? /禁用/ : /取消/);
        await click('previous');
        assert.equal(approvals,2);
        assert.ok(guest.isDestroyed());
        assert.equal(graph().filter(item=>item.info?.props?.['node.name']?.startsWith('plus-')).length,0);
        assert.ok(!main.isDestroyed());
        await selectMode('Home');
    }
    console.log('AUDIO_DENIAL_OK');
    await js('meeting.leave()');
    await wait(()=>main.isDestroyed(),'leave');
    console.log('CAPTURE_FLOW_OK', result);
}
require('../app/main.cjs');
