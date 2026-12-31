// Linux, private network namespace only. See docs/meeting-stats.md.
// No ICE servers, devices, real Jitsi signalling or external pages.
const assert = require('node:assert/strict');
const { app, BrowserWindow } = require('electron');
const { randomUUID } = require('node:crypto');
const attach = require('../app/bridge.cjs');
const createMedia = require('../app/media.cjs');
const totals = require('../app/meeting-totals.cjs')();

if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY || app.commandLine.getSwitchValue('ozone-platform') !== 'headless'
    || !app.commandLine.hasSwitch('use-fake-device-for-media-stream') || !app.commandLine.hasSwitch('user-data-dir')
    || process.env.JITSI_PLUS_STATS_ISOLATED !== '1') throw Error('isolated headless test required');
app.commandLine.appendSwitch('disable-audio-output');
app.commandLine.appendSwitch('disable-background-networking');

async function exercise(install, media, share) {
    const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
    const check = (ok, name) => { if (!ok) throw Error(name); };
    const tx = new RTCPeerConnection({iceServers:[]}), rx = new RTCPeerConnection({iceServers:[]});
    const ctx = new AudioContext({sinkId:{type:'none'}});
    const tone = hz => {
        const wave = ctx.createOscillator(), out = ctx.createMediaStreamDestination();
        wave.frequency.value = hz;
        wave.connect(out);
        wave.start();
        return out.stream.getAudioTracks()[0];
    };
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const brush = canvas.getContext('2d');
    let frame = 0;
    const timer = setInterval(() => {
        brush.fillStyle = '#215751';
        brush.fillRect(0,0,320,180);
        brush.fillStyle = 'white';
        brush.fillRect(++frame * 4 % 300,80,20,20);
    },70);
    const video = canvas.captureStream(15).getVideoTracks()[0];
    const local = {getTrack:()=>video,getVideoType:()=>share ? 'desktop' : 'camera',isMuted:()=>false};
    const remote = [];
    const member = {getId:()=> 'remote',getTracks:()=>remote,getDisplayName:()=> 'fixture'};
    const room = {isJoined:()=>true,myUserId:()=> 'fixture',getLocalTracks:()=>[local],getParticipants:()=>[member],
        getActivePeerConnection:()=>({peerconnection:tx}),isP2PActive:()=>true};
    window.APP = {conference:{_room:room,isLocalAudioMuted:()=>false,isLocalVideoMuted:()=>false}};
    install({},media);
    const original = tx.getStats.bind(tx);
    let report, reads = 0;
    tx.getStats = async () => {
        reads++;
        report = await original();
        return report;
    };
    try {
        await ctx.resume();
        for (const pc of [tx,rx]) pc.ontrack = event => {
            if (pc === tx) remote.push({ getTrack:()=>event.track, isAudioTrack:()=>true, isMuted:()=>false });
            const player = document.createElement(event.track.kind);
            player.srcObject = new MediaStream([event.track]);
            document.body.append(player);
            player.play().catch(()=>{});
        };
        tx.onicecandidate = e => e.candidate && rx.addIceCandidate(e.candidate);
        rx.onicecandidate = e => e.candidate && tx.addIceCandidate(e.candidate);
        tx.addTrack(tone(410));
        tx.addTrack(video);
        await tx.setLocalDescription(await tx.createOffer());
        await rx.setRemoteDescription(tx.localDescription);
        rx.addTrack(tone(670));
        await rx.setLocalDescription(await rx.createAnswer());
        await tx.setRemoteDescription(rx.localDescription);
        let ready = false;
        for (let i=0;i<80;i++) {
            const received = [...(await rx.getStats()).values()].filter(r=>r.type === 'inbound-rtp');
            if (received.some(r=>r.framesDecoded > 0) && received.some(r=>r.totalAudioEnergy > 0)
                && [...(await original()).values()].some(r=>r.type === 'inbound-rtp' && r.totalAudioEnergy > 0)) {
                ready = true;
                break;
            }
            await sleep(100);
        }
        if (!ready) {
            const inbound = report => [...report.values()].filter(r => r.type === 'inbound-rtp')
                .map(r => [r.kind,r.packetsReceived,r.framesDecoded,r.totalAudioEnergy]);
            throw Error('media not ready ' + JSON.stringify([tx.connectionState,inbound(await original()),inbound(await rx.getStats())]));
        }
        const sample = async () => {
            const {meetingStats:data,stats} = await window.plusCall('state');
            const n = data.network;
            check(n.status === 'live','no live report (' + n.status + ')');
            const tr = [...report.values()].filter(row => row.type === 'transport');
            check(tr.length === 1,'expected bundled transport');
            const pair = report.get(tr[0].selectedCandidatePairId);
            check(n.sentBytes === tr[0].bytesSent && n.receivedBytes === tr[0].bytesReceived,'transport totals');
            check(n.rttMs === Math.round(pair.currentRoundTripTime * 1000),'selected RTT');
            for (const [key,field] of [['availableUpBps','availableOutgoingBitrate'],['availableDownBps','availableIncomingBitrate']]) {
                check(n[key] === (Number.isFinite(pair[field]) ? Math.round(pair[field]) : null),'bandwidth estimate');
            }
            const audio = [...report.values()].find(r=>r.type === 'inbound-rtp' && r.kind === 'audio');
            check(stats.length === 1 && stats[0].rtt === n.rttMs,'existing receiver statistics');
            return { data, transport:tr[0], audio, kbps:stats[0].kbps };
        };
        const before = await sample();
        check(before.data.network.upBps === null,'premature bitrate');
        await sleep(1050);
        const after = await sample();
        const delta = field => Math.round(8000 * (after.transport[field] - before.transport[field])
            / (after.transport.timestamp - before.transport.timestamp));
        const { network:n, joinedMs, sharingMs, meetingMs } = after.data;
        check(reads === 2 && n.upBps > 0 && n.downBps > 0,'sample count and positive rates');
        check(n.upBps === delta('bytesSent') && n.downBps === delta('bytesReceived'),'measured rates');
        check(after.kbps === Math.round(8 * (after.audio.bytesReceived - before.audio.bytesReceived)
            / (after.audio.timestamp - before.audio.timestamp)),'shared report and receiver bitrate');
        check(joinedMs >= 1000 && (share ? sharingMs === joinedMs : sharingMs === 0) && meetingMs === null,'durations');
        return after.data;
    } finally {
        clearInterval(timer);
        video.stop();
        tx.close();
        rx.close();
        await ctx.close();
    }
}

app.whenReady().then(async () => {
    async function run(share) {
        const win = new BrowserWindow({ show:false, webPreferences:{ partition:'stats-' + randomUUID(),
            sandbox:true, contextIsolation:true, nodeIntegration:false, backgroundThrottling:false } });
        const page = win.webContents;
        page.setAudioMuted(true);
        page.session.setPermissionCheckHandler(()=>false);
        page.session.setPermissionRequestHandler((_wc,_perm,done)=>done(false));
        page.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,done)=>done({cancel:true}));
        try {
            await page.loadURL('about:blank');
            return await page.executeJavaScript('(' + exercise + ')(' + attach + ',' + createMedia + ',' + share + ')',true);
        } finally { win.destroy(); }
    }
    const [main,guest] = await Promise.all([run(false),run(true)]);
    const result = totals.update(main,guest);
    for (const field of ['sentBytes','receivedBytes','upBps','downBps']) {
        assert.equal(result.total[field],main.network[field] + guest.network[field]);
    }
    const stopped = totals.update(main,null);
    assert.equal(stopped.total.sentBytes,result.total.sentBytes);
    assert.equal(stopped.total.upBps,main.network.upBps);
    assert.equal(stopped.total.sharingMs,guest.sharingMs);
    console.log('MEETING_STATS_RTC_OK', JSON.stringify({main:main.network,guest:guest.network,total:result.total}));
    app.exit(0);
}).catch(error => { console.error(error.message); app.exit(1); });
