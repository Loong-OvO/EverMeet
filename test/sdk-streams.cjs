// Isolated real Chromium links. A synthetic bridge maps the SDK constraint
// to a sender encoding. This measures RTP, not production JVB behaviour.
module.exports = async function streams() {
    const delay = ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const pcs = [];
    const original = conference.setReceiverConstraints;
    const mainPC=conference.getActivePeerConnection;
    window.transportSamples={main:[],guest:[]};
    const guestPC = aux.getActivePeerConnection;
    let video;
    const participants = conference.getParticipants;
    const adapters = [];
    const nonce = crypto.randomUUID();
    const mock = (id,link)=>({getId:()=>id,getProperty:()=>link,getDisplayName:()=>'小满',
        isModerator:()=>false,getRole:()=>'participant'});
    conference.getParticipants = ()=>[mock('sample','1:owner:cast:'+nonce),mock('cast','1:guest:sample:'+nonce)];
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
            if(track.kind==='audio'){
                const id = room===conference?'sample':'cast';
                const adapter = {isLocal:()=>false,getType:()=>track.kind,getParticipantId:()=>id,
                    attach:el=>{el.srcObject=new MediaStream([track]);},detach:()=>{},on:()=>{},isMuted:()=>false};
                adapters.push(adapter);
                addRemote(adapter);
                tile('sample','小满');
                return;
            }
            video = {isLocal:()=>false,getType:()=>track.kind,getParticipantId:()=>'cast',
                getSourceName:()=>'sample-v0',getVideoType:()=>'desktop',getTrack:()=>track,
                attach:el=>{el.srcObject=new MediaStream([track]);},detach:()=>{},on:()=>{},isMuted:()=>false};
            addRemote(video);
        };
        // Both local descriptions must opt into Opus stereo. This peer
        // fixture models a compatible receiver, not an SDP override in EverMeet.
        function stereo(desc) {
            if (room!==aux) return desc;
            const pt = desc.sdp.match(/a=rtpmap:(\d+) opus\//i)[1];
            return {type:desc.type,sdp:desc.sdp.split('\r\n').map(line=>
                line.startsWith('a=fmtp:'+pt+' ') ? line+';stereo=1;sprop-stereo=1' : line).join('\r\n')};
        }
        await tx.setLocalDescription(stereo(await tx.createOffer()));
        await rx.setRemoteDescription(tx.localDescription);
        await rx.setLocalDescription(stereo(await rx.createAnswer()));
        await tx.setRemoteDescription(rx.localDescription);
        const history=window.transportSamples[room===aux?'guest':'main'];
        const get=tx.getStats.bind(tx);
        tx.getStats=async(...args)=>{
            const report=await get(...args);
            const row=[...report.values()].find(r=>r.type==='transport'&&r.dtlsState==='connected');
            if(row)history.push([row.timestamp,row.bytesSent,row.bytesReceived]);
            return report;
        };
        room.getActivePeerConnection=()=>({peerconnection:tx});
    }
    async function analyse(raw) {
        const reader = new MediaStreamTrackProcessor({track:raw}).readable.getReader();
        const power = [0,0,0,0];
        let frames = 0, channels, diff = 0, energy = 0;
        while (frames < 72000) {
            const {value} = await reader.read();
            try {
                channels = value.numberOfChannels;
                const samples = [0,1].map(side => {
                    const block = new Float32Array(value.numberOfFrames);
                    value.copyTo(block,{planeIndex:Math.min(side,channels-1),format:'f32-planar'});
                    return block;
                });
                for (let i=0;i<value.numberOfFrames;i++) {
                    diff += (samples[0][i]-samples[1][i])**2;
                    energy += samples[0][i]**2 + samples[1][i]**2;
                }
                for (let index=0;index<4;index++) {
                    const step = 2*Math.PI*(index%2 ? 1000 : 500)/value.sampleRate;
                    let a=0,b=0;
                    for (let i=0;i<value.numberOfFrames;i++) {
                        a += samples[index>>1][i]*Math.cos(i*step);
                        b += samples[index>>1][i]*Math.sin(i*step);
                    }
                    power[index] += a*a+b*b;
                }
                frames += value.numberOfFrames;
            } finally { value.close(); }
        }
        reader.releaseLock();
        const db = ratio => Math.round(10*Math.log10(Math.max(1e-10,ratio)));
        return {channels,cross:db(Math.max(power[1]/power[0],power[2]/power[3])),
            diff:db(diff/energy),energy:Math.round(energy)};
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
        window.memberRequest=desired;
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
        const el = remote.get(video);
        document.querySelector('.watchControls button').id='detach';
        document.querySelector('.watchControls button:last-child').id='float';
        await enforce(2160);
        window.loopReady=true;
        const track = remote.get(adapters[1]).srcObject.getAudioTracks()[0];
        const stereo = Promise.all([analyse(track),analyse(senders.get('system').track)]);
        await delta('live');
        [rows.received,rows.source]=await stereo;
        const sliders = [...$('mixRows').querySelectorAll('input')];
        for (const [i,input] of sliders.entries()){
            input.value = i===0 ? '20':'70';
            input.dispatchEvent(new Event('input'));
        }
        rows.playback=sliders.length===2 && remote.get(adapters[0]).volume===.2
            && remote.get(adapters[1]).volume===.7 && tiles.get('cast').hidden;
        window.mixReady=true;
        for (let i=0;i<500 && !window.viewerReady;i++) await delay(100);
        if (!window.viewerReady) throw Error('missing viewer');
        el.hidden = true;
        await delay(200);
        await enforce(2160);
        window.viewerOnly=true;
        for(let i=0;i<120&&!window.watchMembers;i++)await delay(100);
        if(!window.watchMembers)throw Error('member handoff');
        await enforce(2160);
        await delta('member');
        window.stripOnly=true;
        for(let i=0;i<120&&!window.memberStripDone;i++)await delay(100);
        if(!window.memberStripDone)throw Error('member strip');
        for (let i=0;i<120 && desired!==0;i++) await delay(100);
        await enforce(0);
        window.noneVisible=true;
        setGain('sendVoice',0);
        await delta('hidden');
        el.hidden = false;
        await enforce(2160);
        setGain('sendVoice',100);
        setGain('mixShare',0);
        await delta('restored');
        // Keep the real sender alive until the UI has sampled it.
        for(let i=0;i<120&&!window.readStats;i++)await delay(100);
        if(!window.readStats)throw Error('sender stats');
        rows.cap = senders.get('system').getParameters().encodings[0].maxBitrate;
        return rows;
    } finally {
        setGain('mixShare',100);
        conference.getParticipants = participants;
        adapters.forEach(removeRemote);
        tiles.get('cast')?.remove();
        tiles.delete('cast');
        if (video) removeRemote(video);
        tiles.get('sample')?.remove();
        tiles.delete('sample');
        conference.setReceiverConstraints=original;
        conference.getActivePeerConnection=mainPC;
        aux.getActivePeerConnection=guestPC;
        for (const pc of pcs) pc.close();
    }
};
