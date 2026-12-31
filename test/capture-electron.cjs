// Run only in the isolated headless environment described in capture-acceptance.md.
const assert = require('node:assert/strict');
const electron = require('electron');
const { app, BrowserWindow } = electron;
const path = require('node:path');
const fixture = require('./capture-fixture.cjs');
const probe = require('../app/probe.cjs');
const createMedia = require('../app/media.cjs');
const { profile, systemSession } = require('../app/capture/session.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve,ms));
const { broker, installDisplay } = require('../app/capture/display.cjs');

if (process.platform !== 'linux' || process.env.DISPLAY || process.env.WAYLAND_DISPLAY
    || app.commandLine.getSwitchValue('ozone-platform') !== 'headless'
    || !app.commandLine.hasSwitch('use-fake-device-for-media-stream')) throw Error('headless fake devices required');

app.whenReady().then(async () => {
    const origin = 'https://meet.invalid';
    const win = new BrowserWindow({ show:false, webPreferences:{
        sandbox:true, contextIsolation:true, nodeIntegration:false, backgroundThrottling:false,
        preload:path.resolve(__dirname, '../app/capture/receiver.cjs')
    } });
    const wc = win.webContents;
    wc.setAudioMuted(true);
    const run = js => wc.executeJavaScript(js,true);
    wc.session.protocol.handle('https', () => new Response('<!doctype html><title>Offline</title>',
        { headers:{'Content-Type':'text/html'} }));
    wc.session.setPermissionRequestHandler((_wc, _permission, done) => done(false));
    let choice = 0, stopped = 0, grants = 0;
    let permission = 'denied';
    const display = broker({ wc, win, origin, platform:'darwin', allowed:() => true, ended:() => stopped++,
        report:message => console.log(message), profile:{width:640,height:360,fps:12,hint:'detail'}
    }, { ...electron, systemPreferences:{getMediaAccessStatus:type => {
        assert.equal(type,'screen');
        return permission;
    }}, ...require('./canvas-display.cjs')(() => grants++, () => choice) });
    await wc.loadURL(origin);
    assert.equal(await run('(' + installDisplay.toString() + ')()'),true);
    assert.equal(await run('(' + probe.toString() + ')(' + JSON.stringify(profile({mode:'custom',width:640,height:360,fps:12,hint:'detail',systemAudio:true})) + ')'), true);
    const start = 'navigator.mediaDevices.getDisplayMedia({video:true,audio:true})';
    assert.equal(await run(start + '.then(()=>false,e=>e.name)'), 'NotAllowedError');
    assert.ok(!display.live);
    permission = 'granted';
    assert.equal(await run(start + '.then(()=>false,e=>e.name)'), 'NotAllowedError');
    assert.equal(grants,0);
    choice = 1;
    await run(start + '.then(s=>{window.stream=s},e=>{throw Error(e.name+e.message)})');
    assert.ok(display.live);
    assert.equal(grants,1);
    assert.equal(await run('stream.getAudioTracks().length'), 0);
    await run('stream.getVideoTracks()[0].applyConstraints({frameRate:{min:5}})');
    assert.equal(await run('stream.getVideoTracks()[0].getConstraints().frameRate.max'),12);
    const size = await run(`(async () => {
        const reader = new MediaStreamTrackProcessor({track:stream.getVideoTracks()[0]}).readable.getReader();
        const {value} = await reader.read();
        const size = [value.displayWidth,value.displayHeight];
        value.close();
        return size;
    })()`);
    assert.deepEqual(size,[640,360]);
    assert.ok(display.live.fps <= 12);
    assert.equal(await run("stream.getVideoTracks()[0].contentHint"),'detail');
    await audio(true);
    await run('stream.getTracks().forEach(t=>t.stop())');
    await new Promise(resolve => setTimeout(resolve,350));
    assert.equal(stopped,1);
    assert.ok(!display.live);
    console.log('DISPLAY_OK',size);
    await run(start + '.then(s=>{window.stream=s})');
    assert.ok(display.live);
    electron.screen.emit('display-removed');
    await delay(250);
    assert.equal(stopped,2);
    assert.ok(!display.live);
    assert.equal(await run('stream.getVideoTracks()[0].readyState'),'ended');
    await run(start + '.then(s=>{window.stream=s})');
    assert.ok(display.live);
    permission = 'denied';
    await delay(850);
    assert.equal(stopped,3);
    assert.ok(!display.busy);
    assert.equal(await run('stream.getVideoTracks()[0].readyState'),'ended');
    console.log('MAC_PERMISSION_FIXTURE_REVOKED');
    wc.reload();
    await require('node:events').once(wc,'did-finish-load');
    assert.equal(await run('(' + probe.toString() + ')(' + JSON.stringify(profile({video:false,systemAudio:true})) + ')'),true);
    assert.equal(await run(start+'.then(()=>false,()=>true)'),true);
    await audio(false);
    assert.equal(grants,3);

    async function audio(video) {
        await run('(' + fixture.toString() + ')()');
        let released = false, failure, count = 0;
        const session = systemSession({wc,win,origin,valid:()=>true,failed:message=>{ failure = message; }},
            { ...electron, dialog:{showMessageBox:async () => ({response:1})} },
            ({send}) => {
                const frame = new Int16Array(1920);
                const timer = setInterval(() => {
                    for (let i=0;i<960;i++) {
                        const phase = 2*Math.PI*(count*960+i)/48000;
                        frame[2*i] = 3000*Math.sin(phase*440);
                        frame[2*i+1] = 3000*Math.sin(phase*880);
                    }
                    send(frame);
                    count++;
                },20);
                return () => { released = true; clearInterval(timer); };
            });
        try {
            for (let i=0;i<75 && !failure && !await run('energy()');i++) await delay(100);
            assert.ok(!failure,failure);
            assert.ok(session.live);
            assert.ok(await run('energy()'));
            const state = await run("plusShare('state')");
            assert.ok(state.systemAudio && state.capturing);
            assert.equal(state.video,video);
            assert.ok(await run('share.desktopAudioTrack === local && share.isSharingAudio'));
            if (createMedia().shareGain) {
                await run('window.media = (' + createMedia.toString() + ')();void 0');
                const info = await run('media.local(APP.conference._room,true)');
                assert.ok(info.shareGainAvailable && info.shareAudioSender);
                await run('media.shareGain(APP.conference._room,.5)');
                console.log('BRIDGE_GAIN_OK');
            } else await run("plusShare('gain',0.5)");
            await delay(500);
            assert.ok(Math.abs(await run("plusShare('state').volume")-.5)<.01);
            await run(video ? "plusShare('stop')" : "navigator.mediaDevices.dispatchEvent(new Event('devicechange'))");
            await delay(350);
            assert.ok(released);
            assert.ok(!await run("plusShare('state').capturing"));
            assert.ok(await run('disposed && !local && !share.desktopAudioTrack && !share.isSharingAudio'));
            console.log(video ? 'COMBINED_OK' : 'AUDIO_ONLY_OK',count);
        } finally { session.stop(); }
    }
    win.destroy();
    app.exit(0);
}).catch(e => { console.error(e); app.exit(1); });
