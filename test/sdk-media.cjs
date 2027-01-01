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
            getSourceName:()=>'sample-v0',getTrack:()=>track,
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
    // Only the isolated loopback sender changes. SDK-owned tracks are untouched.
    let marker, timer;
    window.markVideo = async source=>{
        if (!marker) {
            const canvas = document.createElement('canvas');
            canvas.width = 640;
            canvas.height = 360;
            const ctx = canvas.getContext('2d');
            const paint = ()=>{
                ctx.fillStyle = '#cf314d';
                ctx.fillRect(0,0,320,360);
                ctx.fillStyle = '#2465dd';
                ctx.fillRect(320,0,320,360);
                ctx.font = 'bold 44px sans-serif';
                ctx.fillStyle = 'white';
                ctx.textAlign = 'center';
                ctx.fillText('左  LEFT',160,180);
                ctx.fillText('右  RIGHT',480,180);
            };
            timer = setInterval(paint,100);
            marker = canvas.captureStream(10).getVideoTracks()[0];
            await tx.getSenders().find(s=>s.track.kind==='video').replaceTrack(marker);
        }
        const track = tracks.find(t=>t.getType()==='video');
        removeRemote(track);
        track.getVideoType = ()=>source;
        addRemote(track);
        tile('remote',source === 'desktop' ? '共享画面' : '远端摄像头');
    };
    // Only the measurement adapter uses the isolated receiver, not the room transport.
    const originalConnection=window.controls.connection;
    window.controls.connection=()=>rx;
    window.endLoop = ()=>{
        window.controls.connection=originalConnection;
        clearInterval(timer);
        marker?.stop();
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
