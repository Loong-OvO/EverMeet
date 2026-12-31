// Runs in the isolated SDK renderer. Use the actual SDK local tracks,
// both Chromium peer connections and real RTCRtpReceiver tracks. Only
// signalling and remote participant metadata are simulated.
module.exports = async function loopback() {
    const tx = new RTCPeerConnection({iceServers:[]}), rx = new RTCPeerConnection({iceServers:[]});
    const bundle = new MediaStream(conference.getLocalTracks().map(track=>track.getTrack()));
    window.testSources = bundle.getTracks();
    for (const track of window.testSources) tx.addTrack(track,bundle);
    tx.onicecandidate = ({candidate})=>{ if (candidate) rx.addIceCandidate(candidate); };
    rx.onicecandidate = ({candidate})=>{ if (candidate) tx.addIceCandidate(candidate); };
    const events = sdk.events.conference;
    const tracks = [];
    rx.ontrack = ({track})=>{
        const adapter = {
            isLocal:()=>false, getType:()=>track.kind, getParticipantId:()=>'remote',
            attach:el=>{ el.srcObject = new MediaStream([track]); },
            detach:el=>{ el.srcObject = null; },
            isMuted:()=>track.muted, on:(_,listener)=>{
                track.onunmute = track.onmute = listener;
            }
        };
        tracks.push(adapter);
        addRemote(adapter);
        conference.eventEmitter.emit(events.DISPLAY_NAME_CHANGED,'remote','小满');
    };
    await tx.setLocalDescription(await tx.createOffer());
    await rx.setRemoteDescription(tx.localDescription);
    await rx.setLocalDescription(await rx.createAnswer());
    await tx.setRemoteDescription(rx.localDescription);
    window.endLoop = ()=>{
        for (const track of tracks) removeRemote(track);
        conference.eventEmitter.emit(events.USER_LEFT,'remote');
        tx.close();
        rx.close();
    };
    for (let i=0;i<80;i++) {
        const incoming = [...(await rx.getStats()).values()].filter(row=>row.type === 'inbound-rtp');
        const audio = incoming.find(row=>row.kind === 'audio');
        const video = incoming.find(row=>row.kind === 'video');
        const el = tiles.get('remote');
        if (audio?.totalAudioEnergy > 0 && video?.framesDecoded > 2 && el?.querySelector('video')?.videoWidth
            && el.querySelector('audio')?.currentTime > 0 && !el.querySelector('audio').muted) {
            return {audioBytes:audio.bytesReceived,videoBytes:video.bytesReceived,frames:video.framesDecoded};
        }
        await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw Error('WebRTC media not received');
};
