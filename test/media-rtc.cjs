// Run with Electron, e.g. --headless --ozone-platform=headless --disable-gpu --alsa-output-device=null test/media-rtc.cjs
// The conference adapter is a fixture. Audio graphs, video frames, RTP, players and stats are Chromium's.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const createMedia = require('../app/media.cjs');
const directory = path.resolve(__dirname,'../node_modules/.media');
fs.mkdirSync(directory,{ recursive:true });
app.setPath('userData',path.join(directory,'rtc'));
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('ozone-override-screen-size','1024,720');
app.commandLine.appendSwitch('disable-audio-output');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-features','WebRtcHideLocalIpsWithMdns');
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND');

async function exercise(factory) {
    const check = (ok, name) => { if (!ok) throw Error(name); };
    const delay = ms => new Promise(resolve => setTimeout(resolve,ms));
    const until = async (fn,name) => {
        for (let i=0;i<80;i++) {
            if (await fn()) return;
            await delay(100);
        }
        throw Error(name);
    };
    // A null ALSA device can run the clock much faster than real time. Use Chromium's silent real-time sink.
    window.AudioContext = class extends AudioContext {
        constructor() { super({sinkId:{type:'none'}}); }
    };
    const context = new AudioContext();
    await context.resume();
    const send = factory(), guest = factory(), receive = factory();
    const sources = [], peers = [], timers = [];
    function tone(hz) {
        const wave = context.createOscillator(), level = context.createGain();
        wave.frequency.value = hz;
        level.gain.value = .065;
        const out = context.createMediaStreamDestination();
        wave.connect(level).connect(out);
        wave.start();
        return out.stream.getAudioTracks()[0];
    }
    function screen(id, fps) {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 360;
        const brush = canvas.getContext('2d');
        let frame = 0;
        timers.push(setInterval(() => {
            brush.fillStyle = id === 'share-a' ? '#1b4352' : '#52334a';
            brush.fillRect(0,0,640,360);
            brush.fillStyle = 'white';
            brush.font = '28px sans-serif';
            brush.fillText('Offline WebRTC    ' + id,30,60);
            brush.font = '16px monospace';
            brush.fillText('Synthetic canvas   640 x 360   frame ' + (++frame),30,100);
            brush.fillRect(30 + frame * 5 % 540,160,40,40);
        },1000/fps));
        return canvas.captureStream(fps).getVideoTracks()[0];
    }
    for (const [id,frequency,fps] of [['a',350],['share-a',620,8],['b',810],['share-b',1050,20]]) {
        const raw = tone(frequency);
        const stream = new MediaStream([raw]);
        if (fps) stream.addTrack(screen(id,fps));
        const senders = [];
        // Reproduce LJM's one-effect slot and track replacement on actual RTP senders.
        const track = {
            getTrack:()=>track.current, current:raw, isMuted:()=>!track.current.enabled,
            async setEffect(effect) {
                check(effect.isEnabled(track),'effect incompatible');
                track._streamEffect = effect;
                track.current = effect.startEffect(new MediaStream([raw])).getAudioTracks()[0];
                await Promise.all(senders.map(s => s.replaceTrack(track.current)));
            }
        };
        sources.push({id,stream,senders,track,raw});
    }
    const mic = sources[0].track, share = sources[1].track;
    // Use an actual Web Audio graph in the shape of Web's noise effect. The filter here
    // is a pass-through, so this tests graph preservation, not noise reduction quality.
    const filter = context.createGain(), filtered = context.createMediaStreamDestination();
    const original = sources[2].raw, processed = sources[2].track;
    context.createMediaStreamSource(new MediaStream([original])).connect(filter).connect(filtered);
    sources[2].stream.removeTrack(original);
    processed.current = filtered.stream.getAudioTracks()[0];
    sources[2].stream.addTrack(processed.current);
    processed._streamEffect = { _noiseSuppressorNode:filter, _audioDestination:filtered };
    const otherMic = {getLocalAudioTrack:()=>processed};
    const processedGain = factory();
    const local = {getLocalAudioTrack:()=>mic};
    const participants = { remote:new Map([['share-a-v0',{}],['share-b-v0',{}]]), pinnedParticipant:'b' };
    window.APP = { store:{
        getState:()=>({'features/screen-share':{desktopAudioTrack:share},'features/base/participants':participants}),
        dispatch:action => { participants.pinnedParticipant = action.participant.id; }
    }};
    async function connect() {
        const tx = new RTCPeerConnection({iceServers:[]}), rx = new RTCPeerConnection({iceServers:[]});
        peers.push(tx,rx);
        const members = new Map(), players = new Map(), tracks = [];
        tx.onicecandidate = e => e.candidate && rx.addIceCandidate(e.candidate);
        rx.onicecandidate = e => e.candidate && tx.addIceCandidate(e.candidate);
        rx.ontrack = e => {
            const { id } = sources.find(source => source.stream.id === e.streams[0].id);
            if (!members.has(id)) {
                const list = [];
                members.set(id,{getId:()=>id,getTracks:()=>list});
            }
            const raw = e.track, audio = raw.kind === 'audio';
            const track = {
                isAudioTrack:()=>audio, isMuted:()=>false, getTrack:()=>raw,
                getVideoType:()=>audio ? undefined : 'desktop', getSourceName:()=>id + (audio ? '-a0' : '-v0'),
                getParticipantId:()=>id, containers:[]
            };
            if (audio) {
                const el = document.createElement('audio');
                el.srcObject = new MediaStream([raw]);
                document.body.append(el);
                el.play();
                track.containers.push(el);
                players.set(id, el);
            }
            members.get(id).getTracks().push(track);
            tracks.push({id,track});
        };
        for (const {stream,senders} of sources) {
            for (const raw of stream.getTracks()) {
                const sender = tx.addTrack(raw,stream);
                if (raw.kind === 'audio') senders.push(sender);
            }
        }
        await tx.setLocalDescription(await tx.createOffer());
        await rx.setRemoteDescription(tx.localDescription);
        await rx.setLocalDescription(await rx.createAnswer());
        await tx.setRemoteDescription(rx.localDescription);
        const room = {getActivePeerConnection:()=>rx,getParticipantById:id=>members.get(id)};
        return { room,tx,rx,players,members,tracks };
    }
    const main = await connect(), third = await connect();
    const videoTarget = sources[1].stream.getVideoTracks()[0];
    const sender = main.tx.getSenders().find(s => s.track === videoTarget);
    const bystander = main.tx.getSenders().find(s => s.track?.kind === 'video' && s !== sender);
    const cap = s => s.getParameters().encodings[0].maxBitrate;
    const before = [cap(sender),cap(bystander)];
    const limiter = factory();
    const screenRoom = { getActivePeerConnection:()=>main.tx, getLocalTracks:()=>[{
        getVideoType:()=> 'desktop', isMuted:()=>false, getTrack:()=>videoTarget
    }] };
    videoTarget.plusTarget = {kbps:850,hint:'detail'};
    await until(() => limiter.local(screenRoom,false).bitrateConfigured,'desktop bitrate');
    check(cap(sender) === 850000 && cap(bystander) === before[1],'wrong sender limited');
    limiter.reset();
    delete videoTarget.plusTarget;
    await until(() => cap(sender) === before[0],'restore sender');
    console.log('RTP_LIMIT_OK');
    const sample = async peer => {
        const report = [...(await peer.rx.getStats()).values()];
        return [...peer.players.values()].map(player => report.find(s => s.type === 'inbound-rtp'
            && s.trackIdentifier === player.srcObject.getTracks()[0].id)?.totalAudioEnergy);
    };
    let previousReport, rawReport;
    const nativeStats = main.rx.getStats.bind(main.rx);
    main.rx.getStats = async () => {
        previousReport = rawReport;
        rawReport = await nativeStats();
        return rawReport;
    };
    const read = () => receive.stats(main.room,main.tracks);
    const mix = () => receive.tick(main.room,[...main.members.values()],{'share-a':'a','share-b':'b'});
    const guestRoom = {getLocalAudioTrack:()=>share,getLocalTracks:()=>[share],getActivePeerConnection:()=>main.tx};
    const power = async peer => {
        const before = await sample(peer);
        await delay(600);
        return (await sample(peer)).map((value,i)=>value - before[i]);
    };
    const pairPower = () => Promise.all([power(main),power(third)]);
    await until(async () => {
        for (const peer of [main,third]) {
            if (peer.players.size !== 4 || !(await sample(peer)).every(n => n > 0)) return false;
        }
        return true;
    },'four live remote audio tracks per receiver');
    mix();
    await read();
    await delay(350);
    const initial = await pairPower();
    check(guest.local(guestRoom,true).shareAudioSender,'no negotiated share sender');
    await send.handle(local,'gain',0);
    await processedGain.handle(otherMic,'gain',.5);
    check(processed._streamEffect._noiseSuppressorNode === filter && processed.current === filtered.stream.getAudioTracks()[0],
        'existing filter replaced');
    await guest.shareGain(guestRoom,.5);
    await delay(550);
    const quiet = await pairPower();
    for (let i=0;i<2;i++) {
        check(quiet[i][0] < initial[i][0] * .02,'mic mute failed');
        const ratio = quiet[i][1] / initial[i][1];
        check(ratio > .1 && ratio < .5,'share send attenuation ' + ratio);
        const filteredRatio = quiet[i][2] / initial[i][2];
        check(filteredRatio > .1 && filteredRatio < .5 && quiet[i][3] > 0,'filter path or other sender affected');
    }
    await processedGain.handle(otherMic,'gain',1);
    await send.handle(local,'gain',1.5);
    await guest.shareGain(guestRoom,0);
    await delay(480);
    const loud = await pairPower();
    for (let i=0;i<2;i++) {
        check(loud[i][0] > initial[i][0] * 1.4 && loud[i][1] < initial[i][1] * .02,'independent return ' + JSON.stringify({initial,quiet,loud}));
    }
    await guest.shareGain(guestRoom,1);
    await receive.handle(main.room,'receive',{id:'a',value:0});
    await receive.handle(main.room,'receive',{id:'share-a',value:.4});
    check(main.players.get('a').volume === 0 && main.players.get('share-a').volume === .4,'local controls');
    check(main.players.get('b').volume === 1 && main.players.get('share-b').volume === 1,'other pair changed');
    check([...third.players.values()].every(el => el.volume === 1),'third receiver affected');
    check(document.querySelectorAll('audio').length === 8,'extra audio players');
    await receive.handle(main.room,'preferences',{voice:1,share:1,duck:true,attenuation:.3});
    receive.speaking('b',.8);
    const attenuated = () => main.players.get('share-a').volume;
    check(attenuated() > .12 && attenuated() < .4,'fade started smoothly');
    await until(()=>Math.abs(attenuated()-.12)<.005,'ducked share');
    check(main.players.get('b').volume === 1 && third.players.get('share-a').volume === 1,'duck leaked');
    await until(()=>attenuated() === .4,'natural duck recovery');
    await receive.handle(main.room,'watch','share-a');
    const video = () => document.querySelector('dialog video');
    check(participants.pinnedParticipant === 'share-a-v0' && video().videoWidth === 640,'pin or decode');
    document.querySelectorAll('dialog button')[1].click();
    check(video().style.width === '125%' && video().muted,'zoom or muted video');
    await receive.handle(main.room,'watch','share-b');
    check(document.querySelectorAll('dialog').length === 1 && participants.pinnedParticipant === 'share-b-v0','switch');
    await read();
    await delay(400);
    const rows = await read();
    for (const row of rows) {
        const raw = main.tracks.find(t => t.track.getSourceName() === row.source).track.getTrack();
        const sample = [...rawReport.values()].find(s => s.type === 'inbound-rtp' && s.trackIdentifier === raw.id);
        const prior = previousReport.get(sample.id);
        const rate = Math.round(8*(sample.bytesReceived-prior.bytesReceived)/(sample.timestamp-prior.timestamp));
        check(row.kbps === rate && row.lost === sample.packetsLost,'bitrate/loss mismatch');
        const pair = rawReport.get(rawReport.get(sample.transportId)?.selectedCandidatePairId);
        if (pair?.currentRoundTripTime != null) check(row.rtt === Math.round(pair.currentRoundTripTime*1000),'rtt mismatch');
        if (row.type === 'desktop') check(row.width === sample.frameWidth && row.height === sample.frameHeight
            && row.fps === (sample.framesPerSecond ?? Math.round(1000*(sample.framesDecoded-prior.framesDecoded)
                /(sample.timestamp-prior.timestamp))), 'dimension/fps mismatch');
    }
    console.log('STATS_MATCH_OK');
    const screens = rows.filter(s=>s.type === 'desktop');
    check(rows.length === 6 && screens.length === 2 && screens.every(s => s.width === 640 && s.height === 360
        && s.kbps > 0 && s.fps > 0),'inbound media stats ' + JSON.stringify(screens));
    sources[1].stream.getVideoTracks()[0].stop();
    main.members.delete('share-a');
    mix();
    check(video().videoWidth === 640 && participants.pinnedParticipant === 'share-b-v0','unrelated share ended');
    const isolated = await pairPower();
    check(isolated[1].every(n => n > 0) && isolated[0].slice(1).every(n => n > 0),'unrelated playback stopped');
    await receive.handle(main.room,'receive',{id:'a',value:1});
    await delay(300);
    const after = await pairPower();
    check(after.every(values => values.every(n => n > 0)),'audio failed to resume ' + JSON.stringify({initial,quiet,loud,after}));
    window.finish = async () => {
        receive.reset();
        check(!video() && participants.pinnedParticipant === 'b','pin not restored');
        mic.current.enabled = false;
        mic._streamEffect.stopEffect();
        check(!sources[0].raw.enabled && mic.current.readyState === 'ended','mute not preserved on effect teardown');
        share._streamEffect.stopEffect();
        original.stop();
        timers.forEach(clearInterval);
        peers.forEach(pc=>pc.close());
        for (const source of sources) source.stream.getTracks().forEach(track=>track.stop());
        await context.close();
    };
    return { screens, shareEnergyRatios:quiet.map((p,i)=>p[1]/initial[i][1]), micEnergyRatios:loud.map((p,i)=>p[0]/initial[i][0]) };
}

app.whenReady().then(async () => {
    const win = new BrowserWindow({width:960,height:620,webPreferences:{sandbox:true,backgroundThrottling:false}});
    const wc = win.webContents;
    wc.session.setPermissionRequestHandler((_wc,perm,done)=>done(perm === 'fullscreen'));
    wc.session.protocol.handle('https',()=>new Response('<!doctype html><body style="background:#111829">', {
        headers:{'Content-Type':'text/html','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'"}
    }));
    await win.loadURL('https://offline.invalid/');
    const result = await wc.executeJavaScript('(' + exercise + ')(' + createMedia + ')',true);
    await wc.executeJavaScript("document.querySelectorAll('dialog button')[2].click()",true);
    await new Promise(resolve=>setTimeout(resolve,350));
    if (!await wc.executeJavaScript('!!document.fullscreenElement')) throw Error('fullscreen failed');
    const screenshot = await win.capturePage();
    if (screenshot.getSize().width < 640) throw Error('capture size');
    const output = process.env.JITSI_PLUS_UI_SHOTS || directory;
    fs.mkdirSync(output,{recursive:true});
    fs.writeFileSync(path.join(output,'media-rtc.png'),screenshot.toPNG());
    await wc.executeJavaScript('window.finish()');
    console.log('MEDIA_RTC_OK',JSON.stringify(result));
    app.exit(0);
}).catch(error => { console.error(error.message); app.exit(1); });
