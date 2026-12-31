// Isolated real Chromium links. A synthetic bridge maps the SDK constraint
// to a sender encoding. This measures RTP, not production JVB behaviour.
module.exports = async function streams() {
    const delay = ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const pcs = [];
    const original = conference.setReceiverConstraints;
    const guestPC = aux.getActivePeerConnection;
    const elements = [];
    const senders = new Map();
    const pairs = [];
    const rows = {};
    const setGain = (id,n)=>{
        const input = $(id).querySelector('input');
        input.value = n;
        input.dispatchEvent(new Event('input'));
    };
    async function link(room) {
        const tx = new RTCPeerConnection({iceServers:[]}), rx = new RTCPeerConnection({iceServers:[]});
        pcs.push(tx,rx);
        pairs.push(rx);
        for (const local of room.getLocalTracks()) {
            const raw = local.getTrack();
            const name = raw.kind==='video'?'screen':room===conference?'voice':'system';
            senders.set(name,tx.addTrack(raw,new MediaStream([raw])));
        }
        tx.onicecandidate = ({candidate})=>{ if (candidate) rx.addIceCandidate(candidate); };
        rx.onicecandidate = ({candidate})=>{ if (candidate) tx.addIceCandidate(candidate); };
        rx.ontrack = ({track})=>{
            const el = document.createElement(track.kind);
            elements.push(el);
            el.autoplay = true;
            el.muted = track.kind==='video';
            el.srcObject = new MediaStream([track]);
            tile('sample','离线回环').prepend(el);
            if (track.kind==='video') media.watch('sample-v0',el);
        };
        await tx.setLocalDescription(await tx.createOffer());
        await rx.setRemoteDescription(tx.localDescription);
        await rx.setLocalDescription(await rx.createAnswer());
        const answer = rx.localDescription;
        await tx.setRemoteDescription({type:'answer',sdp:answer.sdp.replace(/a=fmtp:111 [^\r\n]+/g,'$&;stereo=1')});
        if (room===aux) aux.getActivePeerConnection = ()=>({peerconnection:tx});
    }
    async function measure() {
        const values = {};
        for (const [i,rx] of pairs.entries()) {
            for (const row of (await rx.getStats()).values()) {
                if (row.type!=='inbound-rtp') continue;
                const key = row.kind==='video'?'screen':i?'system':'voice';
                values[key] = {ssrc:row.ssrc,bytes:row.bytesReceived,frames:row.framesDecoded,energy:row.totalAudioEnergy};
            }
        }
        return values;
    }
    async function delta(label) {
        await delay(600);
        const a = await measure();
        await delay(1350);
        const b = await measure();
        const row = {};
        for (const key of ['screen','voice','system']) {
            if (!a[key] || a[key].ssrc!==b[key]?.ssrc) throw Error('missing or unstable SSRC '+key);
            row[key] = [a[key].ssrc,b[key].bytes-a[key].bytes,key==='screen'?b[key].frames-a[key].frames:
                Math.round(1e6*(b[key].energy-a[key].energy))];
        }
        rows[label] = row;
    }
    let desired;
    conference.setReceiverConstraints = function(request) {
        desired = request.constraints['sample-v0']?.maxHeight;
        return original.call(this,request);
    };
    async function enforce(expected) {
        for (let i=0;i<30 && desired!==expected;i++) await delay(50);
        if (desired!==expected) throw Error('unexpected receive constraint');
        const sender = senders.get('screen');
        const params = sender.getParameters();
        params.encodings[0].active = !!desired;
        await sender.setParameters(params);
    }
    try {
        await link(conference);
        await link(aux);
        const el = elements.find(e=>e.tagName==='VIDEO');
        const second = document.createElement('span');
        elements.push(second);
        tile('sample').append(second);
        second.textContent='副视图';
        media.watch('sample-v0',second);
        await enforce(2160);
        await delta('live');
        el.hidden = true;
        await delay(200);
        await enforce(2160);
        media.unwatch(second);
        await enforce(0);
        setGain('sendVoice',0);
        await delta('hidden');
        el.hidden = false;
        await enforce(2160);
        setGain('sendVoice',100);
        setGain('mixShare',0);
        await delta('restored');
        rows.cap = senders.get('system').getParameters().encodings[0].maxBitrate;
        return rows;
    } finally {
        setGain('mixShare',100);
        for (const el of elements) { media.unwatch(el); el.srcObject=null; el.remove(); }
        tiles.get('sample')?.remove();
        tiles.delete('sample');
        conference.setReceiverConstraints=original;
        aux.getActivePeerConnection=guestPC;
        for (const pc of pcs) pc.close();
    }
};
