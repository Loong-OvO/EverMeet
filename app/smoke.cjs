const { BrowserWindow } = require('electron');
const path = require('node:path');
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

module.exports = async (panel, sandbox, probe) => {
    const wc = panel.webContents;
    assert.equal(await wc.executeJavaScript("!!window.meeting && !!document.querySelector('form') && !window.require"), true);
    const isolated = new BrowserWindow({ show: false, webPreferences: { ...sandbox, backgroundThrottling: false, partition: "smoke" } });
    try {
        await isolated.loadFile(path.join(__dirname, 'smoke.html'));
        await wc.executeJavaScript("localStorage.setItem('probe','yes')");
        assert.equal(await isolated.webContents.executeJavaScript("localStorage.getItem('probe') || typeof window.meeting"), 'undefined');
        await wc.executeJavaScript("localStorage.removeItem('probe')");
        return await isolated.webContents.executeJavaScript('(' + mediaTest.toString() + ')(' + probe.toString() + ')', true);
    } finally {
        isolated.destroy();
    }
};
