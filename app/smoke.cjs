const { once } = require('node:events');
const { room } = require('./policy.cjs');
const assert = require('node:assert/strict');

// Local Chromium media test. Canvas substitutes only for the OS screen picker.
async function mediaTest(install) {
    const canvas = document.createElement('canvas');
    const brush = canvas.getContext('2d');
    const paint = setInterval(() => brush.fillRect(0, 0, 20, 20), 50);
    navigator.mediaDevices.getDisplayMedia = async options => {
        if (options.audio !== false) throw Error('unexpected loopback');
        return canvas.captureStream(10);
    };
    install({ width:1280,height:720,fps:10,tone:false });
    const silent = await navigator.mediaDevices.getDisplayMedia({ video:true,audio:true });
    if (silent.getAudioTracks().length) throw Error('unexpected audio');
    silent.getTracks().forEach(t => t.stop());
    navigator.mediaDevices.getDisplayMedia = async options => {
        if (options.audio !== false) throw Error('unexpected loopback');
        return canvas.captureStream(10);
    };
    install({ width:1280,height:720,fps:10,tone:true });
    const stream = await navigator.mediaDevices.getDisplayMedia({video:true,audio:true});
    const context = new AudioContext();
    const mic = context.createMediaStreamDestination();
    const voice = context.createOscillator();
    const attenuate = context.createGain();
    attenuate.gain.value = .03;
    voice.frequency.value = 660;
    voice.connect(attenuate).connect(mic);
    voice.start();
    await context.resume();
    const peers = [];
    async function connection(source) {
        const tx = new RTCPeerConnection({iceServers:[]});
        const rx = new RTCPeerConnection({iceServers:[]});
        peers.push(tx,rx);
        const received = new MediaStream();
        const player = document.createElement('video');
        player.srcObject = received;
        rx.ontrack = e => { received.addTrack(e.track); player.play().catch(() => {}); };
        tx.onicecandidate = e => e.candidate && rx.addIceCandidate(e.candidate);
        rx.onicecandidate = e => e.candidate && tx.addIceCandidate(e.candidate);
        source.getTracks().forEach(track => tx.addTrack(track,source));
        await tx.setLocalDescription(await tx.createOffer());
        await rx.setRemoteDescription(tx.localDescription);
        await rx.setLocalDescription(await rx.createAnswer());
        await tx.setRemoteDescription(rx.localDescription);
        return { rx, received, player };
    }
    async function read(peer) {
        return [...(await peer.rx.getStats()).values()].filter(s => s.type === 'inbound-rtp');
    }
    try {
        const main = await connection(mic.stream);
        const share = await connection(stream);
        for (let i=0;i<110;i++) {
            await new Promise(resolve => setTimeout(resolve,100));
            const audio = (await read(main)).find(s => s.kind === 'audio');
            const media = await read(share);
            if (main.received.getTracks().length === 1 && share.received.getTracks().length === 2
                && audio?.totalAudioEnergy > 0 && media.some(s => s.kind === 'audio' && s.totalAudioEnergy > 0)
                && media.some(s => s.kind === 'video' && s.framesDecoded > 0)) {
                stream.getVideoTracks()[0].stop();
                await new Promise(resolve => setTimeout(resolve,600));
                const after = (await read(main)).find(s => s.kind === 'audio');
                return stream.getAudioTracks()[0].readyState === 'ended'
                    && after?.totalAudioEnergy > audio.totalAudioEnergy;
            }
        }
        return false;
    } finally {
        clearInterval(paint);
        stream.getTracks().forEach(track => track.stop());
        mic.stream.getTracks().forEach(track => track.stop());
        await context.close();
        peers.forEach(pc => pc.close());
    }
}

module.exports = async (panel, probe, { conference, setRoom }) => {
    if (process.platform === 'win32' && require('electron').app.isPackaged) {
        const { helper } = require('./capture/audio.cjs');
        const check = require('node:child_process').execFileSync(helper, ['--check'], { timeout:10000, windowsHide:true });
        assert.equal(check.toString().trim(), 'PLUS_WASAPI_X64_OK');
    }
    if (require('electron').app.isPackaged) assert.equal(require('electron').app.getName(),'EverMeet');
    const wc = panel.webContents;
    assert.equal(wc.getTitle(),'EverMeet');
    assert.equal(await wc.executeJavaScript("!!window.meeting && !!document.querySelector('form') && !window.require"), true);
    assert.equal(await wc.executeJavaScript("typeof window.process"), "undefined");
    // Exercise the bundled diagnostics script, preload and main-frame IPC
    // without changing a preference or exporting any user data.
    assert.equal(await wc.executeJavaScript(`(async () => {
        const panel = document.getElementById('diagnostics');
        document.getElementById('debug').click();
        const toggle = document.getElementById('diagToggle');
        for (let i = 0; toggle.disabled && i < 100; i++) {
            await new Promise(resolve => setTimeout(resolve, 25));
        }
        const ready = panel.open && !toggle.disabled && panel.querySelectorAll('[role="switch"]').length === 1;
        document.getElementById('diagClose').click();
        return ready && !panel.open;
    })()`), true);
    if (process.env.EVERMEET_EXPECTED_LABEL) {
        const labels = await wc.executeJavaScript(
            "['diagBuild','aboutBuild'].map(id=>document.getElementById(id).textContent)");
        for (const label of labels) assert.equal(label,process.env.EVERMEET_EXPECTED_LABEL);
    }
    const target = room('https://meet.invalid/check', 'Offline');
    setRoom(target);
    const windows = [];
    async function open(sharing) {
        let ready;
        const win = conference(sharing, contents => {
            ready = once(contents, 'did-finish-load');
            contents.session.protocol.handle('https', request => {
                assert.equal(new URL(request.url).origin, target.origin);
                return new Response('<!doctype html><title>Local check</title>', {
                    headers: { 'Content-Type': 'text/html', 'Content-Security-Policy': "default-src 'none'" }
                });
            });
        });
        windows.push(win);
        await ready;
        const page = win;
        assert.equal(await page.executeJavaScript("typeof window.meeting + '/' + typeof require"), 'undefined/undefined');
        return page;
    }
    try {
        const primary = await open(false);
        await primary.executeJavaScript("localStorage.setItem('sessionId','test'); document.cookie='test=1; Secure'");
        const guest = await open(true);
        assert.equal(await primary.executeJavaScript("localStorage.getItem('sessionId') + document.cookie"), "testtest=1");
        assert.equal(await guest.executeJavaScript("location.hash.includes('config.startSilent=true')"), true);
        assert.notEqual(primary.session, guest.session);
        assert.equal(guest.isAudioMuted(), true);
        assert.equal(await guest.executeJavaScript("localStorage.getItem('sessionId') || document.cookie"), '');
        assert.equal(await guest.executeJavaScript("navigator.mediaDevices.getUserMedia({audio:true}).then(()=>false,()=>true)"), true);
        return await guest.executeJavaScript('(' + mediaTest.toString() + ')(' + probe.toString() + ')', true);
    } finally {
        windows.forEach(win => { if (!win.isDestroyed()) win.close(); });
    }
};
