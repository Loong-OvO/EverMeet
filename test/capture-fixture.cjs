// Substitute only Jitsi signaling. Real Web Audio, IPC, track and local WebRTC.
function fixture() {
    const tx = new RTCPeerConnection({iceServers:[]});
    const rx = new RTCPeerConnection({iceServers:[]});
    const player = document.createElement('audio');
    rx.ontrack = event => {
        player.srcObject = new MediaStream([event.track]);
        player.play().catch(() => {});
    };
    tx.onicecandidate = event => event.candidate && rx.addIceCandidate(event.candidate);
    rx.onicecandidate = event => event.candidate && tx.addIceCandidate(event.candidate);
    window.energy = async () => [...(await rx.getStats()).values()]
        .some(item => item.type === 'inbound-rtp' && item.kind === 'audio' && item.totalAudioEnergy > 0);
    window.JitsiMeetJS = {
        createLocalTracksFromMediaStreams:([{stream,mediaType}]) => {
            if (mediaType !== 'audio' || stream.getVideoTracks().length
                || stream.getAudioTracks()[0].getSettings().channelCount !== 2) throw Error();
            return [{stream,getTrack:()=>stream.getAudioTracks()[0],isMuted:()=>false,dispose:()=>{ window.disposed=true; }}];
        }
    };
    window.share = {};
    window.APP = { store:{
        getState:()=>({'features/screen-share':window.share}),
        dispatch:action=>Object.assign(window.share,action)
    }, conference:{ _room:{
        getLocalTracks:()=>[], getActivePeerConnection:()=>tx,
        isJoined:()=>true, getLocalAudioTrack:()=>window.local,
        async addTrack(t) {
            window.local = t;
            tx.addTrack(t.stream.getAudioTracks()[0],t.stream);
            await tx.setLocalDescription(await tx.createOffer());
            await rx.setRemoteDescription(tx.localDescription);
            await rx.setLocalDescription(await rx.createAnswer());
            await tx.setRemoteDescription(rx.localDescription);
        },
        removeTrack(t) {
            if (window.local !== t) throw Error();
            window.local = null;
            tx.close();
            rx.close();
        }
    } } };
}
module.exports = fixture;
