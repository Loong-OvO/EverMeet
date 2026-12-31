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
    install();
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    const tx = new RTCPeerConnection({ iceServers: [] });
    const rx = new RTCPeerConnection({ iceServers: [] });
    try {
        const received = new MediaStream();
        const player = document.createElement("video");
        player.srcObject = received;
        rx.ontrack = event => { received.addTrack(event.track); player.play().catch(() => {}); };
        tx.onicecandidate = e => e.candidate && rx.addIceCandidate(e.candidate);
        rx.onicecandidate = e => e.candidate && tx.addIceCandidate(e.candidate);
        stream.getTracks().forEach(track => tx.addTrack(track, stream));
        await tx.setLocalDescription(await tx.createOffer());
        await rx.setRemoteDescription(tx.localDescription);
        await rx.setLocalDescription(await rx.createAnswer());
        await tx.setRemoteDescription(rx.localDescription);
        for (let i = 0; i < 80; i++) {
            await new Promise(resolve => setTimeout(resolve, 100));
            const inbound = [...(await rx.getStats()).values()].filter(s => s.type === 'inbound-rtp');
            if (received.getTracks().length === 2 && inbound.some(s => s.kind === 'audio' && s.totalAudioEnergy > 0)
                && inbound.some(s => s.kind === 'video' && s.framesDecoded > 0)) {
                stream.getVideoTracks()[0].stop();
                await new Promise(resolve => setTimeout(resolve, 450));
                return stream.getAudioTracks()[0].readyState === 'ended';
            }
        }
        return false;
    } finally {
        clearInterval(paint);
        stream.getTracks().forEach(track => track.stop());
        tx.close();
        rx.close();
    }
}

module.exports = async (panel, probe, { conference, setRoom }) => {
    const wc = panel.webContents;
    assert.equal(await wc.executeJavaScript("!!window.meeting && !!document.querySelector('form') && !window.require"), true);
    assert.equal(await wc.executeJavaScript("typeof window.process"), "undefined");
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
        const page = win.webContents;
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
        windows.forEach(win => { if (!win.isDestroyed()) win.destroy(); });
    }
};
