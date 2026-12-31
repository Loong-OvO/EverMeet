// Offline synthetic PCM through the production guest probe and real Chromium RTP.
// Only signalling is a fixture. SDP changes simulate different peer preferences.
const assert = require('node:assert/strict');
const {app,BrowserWindow} = require('electron');
const probe = require('../app/probe.cjs');
const {profile,guestAddress} = require('../app/capture/session.cjs');
const {room} = require('../app/policy.cjs');
const target = room('https://meet.invalid/Offline','测试');
if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY || app.commandLine.getSwitchValue('ozone-platform') !== 'headless'
    || !app.commandLine.hasSwitch('use-fake-device-for-media-stream')) throw Error('headless fake devices required');
app.commandLine.appendSwitch('disable-audio-output');
app.commandLine.appendSwitch('disable-features','WebRtcHideLocalIpsWithMdns');
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND');

async function exercise({accept,duplicate,limit}) {
    const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
    const want = JSON.parse(new URLSearchParams(location.hash.slice(1)).get('config.audioQuality')).stereo;
    function opus(desc,stereo,bps) {
        const pt = desc.sdp.match(/a=rtpmap:(\d+) opus\//i)[1];
        const sdp = desc.sdp.split('\r\n').map(line => line.startsWith('a=fmtp:' + pt + ' ')
            ? line + ';stereo=' + Number(stereo) + ';sprop-stereo=' + Number(stereo)
                + (bps ? ';maxaveragebitrate=' + bps : '') : line).join('\r\n');
        return {type:desc.type,sdp};
    }
    async function connect(raw,sharing) {
        const tx = new RTCPeerConnection({iceServers:[]});
        const rx = new RTCPeerConnection({iceServers:[]});
        tx.onicecandidate = e => e.candidate && rx.addIceCandidate(e.candidate);
        rx.onicecandidate = e => e.candidate && tx.addIceCandidate(e.candidate);
        const player = document.createElement('audio');
        rx.ontrack = e => {
            player.srcObject = new MediaStream([e.track]);
            player.play().catch(()=>{});
        };
        const sender = tx.addTrack(raw);
        const offer = await tx.createOffer();
        await tx.setLocalDescription(sharing ? opus(offer,want) : offer);
        await rx.setRemoteDescription(tx.localDescription);
        const answer = await rx.createAnswer();
        await rx.setLocalDescription(sharing && accept ? opus(answer,true,limit) : answer);
        await tx.setRemoteDescription(rx.localDescription);
        return {tx,rx,sender,received:player.srcObject.getTracks()[0],close() {
            tx.close(); rx.close(); player.srcObject = null;
        }};
    }
    async function inbound(peer) {
        return [...(await peer.rx.getStats()).values()].find(r=>r.type === 'inbound-rtp');
    }
    window.AudioContext = class extends AudioContext {
        constructor(options) { super({...options,sinkId:{type:'none'}}); }
    };
    const ctx = new AudioContext();
    const voice = ctx.createOscillator(), dest = ctx.createMediaStreamDestination();
    voice.frequency.value = 1370;
    voice.connect(dest);
    voice.start();
    await ctx.resume();
    const mic = await connect(dest.stream.getAudioTracks()[0],false);
    const micBefore = mic.sender.getParameters().encodings[0].maxBitrate;
    let local, peer;
    window.APP = {conference:{_room:{
        isJoined:()=>true,getActivePeerConnection:()=>peer?.tx,getLocalAudioTrack:()=>local,
        async addTrack(t) { local=t; peer=await connect(t.getTrack(),true); },
        async removeTrack() { peer.close(); local=undefined; }
    }}};
    window.JitsiMeetJS = {createLocalTracksFromMediaStreams:([{stream}])=>[{
        getTrack:()=>stream.getAudioTracks()[0],isMuted:()=>false,dispose() {}
    }]};
    const id = crypto.randomUUID();
    await plusShare('system',id);
    const {port1,port2} = new MessageChannel();
    window.postMessage({type:'plus-pcm',id},location.origin,[port2]);
    let seed = 231;
    function noise() {
        seed = seed * 16807 % 2147483647;
        return (seed/2147483647 - .5)*3100;
    }
    const timer = setInterval(()=>{
        const pcm = new Int16Array(1920);
        for (let i=0;i<960;i++) {
            const phase = 2*Math.PI*i/48000;
            pcm[2*i] = 6000*Math.sin(phase*500) + noise();
            pcm[2*i+1] = duplicate ? pcm[2*i] : 6000*Math.sin(phase*1000) + noise();
        }
        port1.postMessage(pcm);
    },20);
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
    for (let n=0;n<60 && !(await inbound(peer))?.totalAudioEnergy;n++) await wait(100);
    await wait(650);
    await plusShare('report');
    const start = await inbound(peer);
    const voiceBefore = await inbound(mic);
    const [source,received] = await Promise.all([analyse(local.getTrack()),analyse(peer.received)]);
    const end = await inbound(peer);
    const {output} = await plusShare('report');
    const rate = Math.round((end.bytesReceived-start.bytesReceived)*8/(end.timestamp-start.timestamp));
    const cap = peer.sender.getParameters().encodings[0].maxBitrate;
    plusShare('gain',.4);
    clearInterval(timer);
    port1.close();
    plusShare('stop');
    await wait(300);
    const unaffected = mic.sender.track.readyState === 'live' && mic.sender.getParameters().encodings[0].maxBitrate === micBefore
        && (await inbound(mic)).totalAudioEnergy > voiceBefore.totalAudioEnergy;
    mic.close();
    await ctx.close();
    return {want,source,received,output,rate,cap,unaffected};
}

app.whenReady().then(async ()=>{
    const window = new BrowserWindow({show:false,webPreferences:{sandbox:true,backgroundThrottling:false}});
    const page = window.webContents;
    page.setAudioMuted(true);
    page.session.setPermissionRequestHandler((_wc,_permission,done)=>done(false));
    page.session.protocol.handle('https',()=>new Response('<!doctype html>',{headers:{'Content-Type':'text/html'}}));
    for (const [preset,accept,duplicate = false,limit,kbps = 80,stereo = true] of [
        ['auto',true],['balanced',true],['hifi',true],['custom',true],['hifi',false],['hifi',true,true],['hifi',true,false,64000],
        ['custom',true,false,undefined,256],['custom',true,false,undefined,24,false],['custom',true,false,undefined,24]
    ]) {
        const options = profile({systemAudio:true,video:false,sound:{preset,custom:{stereo,kbps}}});
        await page.loadURL('about:blank');
        await page.loadURL(guestAddress(target,options));
        assert.equal(await page.executeJavaScript(probe.source(options),true),true);
        const data = await page.executeJavaScript('(' + exercise + ')(' + JSON.stringify({accept,duplicate,limit}) + ')',true);
        console.log('AUDIO_RTC',preset,accept,duplicate,JSON.stringify(data));
        assert.equal(data.want,options.audio.stereo);
        assert.ok(data.unaffected && data.received.energy>0 && data.source.energy>0);
        assert.equal(data.output.stereo,accept);
        assert.equal(data.output.peerLimit,limit);
        assert.equal(data.cap,limit ?? (options.audio.kbps ? options.audio.kbps*1000 : undefined));
        assert.equal(data.output.cap,data.cap);
        assert.ok(data.rate>0 && Math.abs(data.rate-data.output.kbps)<10);
        if (data.cap) assert.ok(data.rate < data.cap/1000*1.2);
        if (data.want && !duplicate) assert.ok(data.source.cross < -15);
        else assert.ok(data.source.diff < -20);
        if (data.want && accept && !duplicate) assert.ok(data.received.cross < -15);
        else assert.ok(data.received.diff < -15);
    }
    window.destroy();
    console.log('AUDIO_RTC_OK');
    app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
