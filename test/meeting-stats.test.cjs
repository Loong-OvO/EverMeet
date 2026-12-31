const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const attach = require('../app/bridge.cjs');
const createMedia = require('../app/media.cjs');
const createTotals = require('../app/meeting-totals.cjs');

const epoch = 1800000000000;
const privateText = 'https://private.invalid/meeting?token=private';
function pc(sent = 100, received = 200) {
    const transport = { id:'tr', type:'transport', timestamp:1, selectedCandidatePairId:'selected',
        bytesSent:sent, bytesReceived:received };
    const pair = { id:'selected', type:'candidate-pair', state:'succeeded', currentRoundTripTime:.012,
        availableOutgoingBitrate:234567, bytesSent:99999, localCandidateId:'sensitive' };
    const inbound = { id:'in', type:'inbound-rtp', transportId:'tr', trackIdentifier:'video',
        ssrc:12, timestamp:1, bytesReceived:800, packetsReceived:99, packetsLost:1, jitter:.017 };
    const rows = [transport,pair,inbound,
        { type:'candidate-pair', id:'old', state:'succeeded', nominated:true, currentRoundTripTime:9 },
        { type:'local-candidate', id:'sensitive', address:privateText },
        { type:'remote-inbound-rtp', id:'remote', bytesReceived:99999 },
        { type:'outbound-rtp', id:'out', bytesSent:99999 }];
    const report = new Map(rows.map(row => [row.id,row]));
    return {
        transport, pair, inbound, report, calls:0, connectionState:'connected',
        async getStats() { this.calls++; return this.report; },
        step(up = 100, down = 300, ms = 1000) {
            transport.timestamp += ms;
            transport.bytesSent += up;
            transport.bytesReceived += down;
            inbound.timestamp += ms;
            inbound.bytesReceived += 1000;
            inbound.packetsReceived += 98;
            inbound.packetsLost += 2;
        }
    };
}

function page() {
    let tick = 0, wall = epoch;
    const events = new EventEmitter();
    const env = { mediaDevices:{}, onLine:true, connection:{type:'wifi',ssid:privateText} };
    const room = {
        joined:true, pc:pc(), key:privateText, peers:[], tracks:[],
        isJoined:() => room.joined, myUserId:() => 'local', getMeetingUniqueId:() => room.key,
        isConnectionInterrupted:() => room.interrupted, isModerator:() => false,
        getParticipants:() => room.peers, getParticipantCount:() => 1 + room.peers.length,
        getLocalTracks:() => room.tracks, isP2PActive:() => room.p2p,
        getActivePeerConnection:() => room.pc && {peerconnection:room.pc},
        addEventListener:events.on.bind(events), removeEventListener:events.off.bind(events)
    };
    const base = { conference:room };
    const client = { _room:room, isLocalAudioMuted:()=>true, isLocalVideoMuted:()=>true };
    const window = { APP:{ conference:client, store:{getState:()=>({'features/base/conference':base})} } };
    vm.runInNewContext('(' + attach.toString() + ')({},' + createMedia + ')',
        { window, navigator:env, Date:{now:()=>wall}, performance:{now:()=>tick}, setTimeout, clearTimeout });
    const state = async () => structuredClone(await window.plusCall('state'));
    const read = async () => (await state()).meetingStats;
    const advance = (ms = 1000, wallMs = ms) => { tick += ms; wall += wallMs; };
    return { env, room, events, base, client, state, read, advance };
}

test('prejoin, lobby and joining do not start a timer; a server timestamp must belong to the joined room',async () => {
    const p = page();
    p.base.conference = p.client._room = undefined;
    assert.equal((await p.read()).phase,'idle');
    p.advance();
    p.base.joining = p.room;
    const waiting = await p.read();
    assert.equal(waiting.phase,'connecting');
    assert.equal(waiting.joinedMs,null);
    p.advance();
    delete p.base.joining;
    p.client._room = p.room;
    p.room.joined = false;
    p.base.passwordRequired = p.room;
    assert.equal((await p.read()).phase,'idle');
    p.room.joined = true;
    delete p.base.passwordRequired;
    p.base.conference = {};
    p.base.conferenceTimestamp = epoch - 30000;
    const first = await p.read();
    assert.equal(first.phase,'joined');
    assert.equal(first.startedAtMs,null);
    assert.equal(first.joinedMs,0);
    assert.equal(first.isModerator,false);
    assert.equal(first.participantCount,1);
    p.base.conference = p.room;
    for (const stamp of [0, NaN, Infinity, epoch / 1000, epoch + 99999, '123.99', privateText, true]) {
        p.base.conferenceTimestamp = stamp;
        assert.equal((await p.read()).meetingMs,null);
    }
    p.base.conferenceTimestamp = String(epoch - 30000);
    p.advance(1000,3600000);
    assert.equal((await p.read()).meetingMs,33000);
    p.advance(1000,-7200000);
    const clock = await p.read();
    assert.equal(clock.meetingMs,34000);
    assert.equal(clock.joinedMs,2000);
    p.advance(3600000);
    assert.equal((await p.read()).joinedMs,2000);
});

test('only negotiated screen sending adds sharing time; interruption pauses it, leave and new room clear it',async () => {
    const p = page();
    const video = {readyState:'live'};
    p.room.tracks = [{getVideoType:()=> 'desktop',getTrack:()=>video,isMuted:()=>false}];
    const transceiver = { currentDirection:'inactive', sender:{track:video,getParameters:()=>({encodings:[{}]})} };
    p.room.pc.getTransceivers = () => [transceiver];
    await p.read();
    p.advance();
    transceiver.currentDirection = 'sendonly';
    assert.equal((await p.read()).sharingMs,0);
    p.advance();
    const sending = await p.read();
    assert.equal(sending.sharingMs,1000);
    assert.equal(sending.joinedMs,2000);
    p.room.interrupted = true;
    p.events.emit('conference.connectionInterrupted');
    const paused = await p.read();
    assert.equal(paused.phase,'reconnecting');
    assert.equal(paused.network.status,'offline');
    p.advance(8000);
    assert.equal((await p.read()).joinedMs,2000);
    p.room.interrupted = false;
    p.room.tracks = [];
    p.room.pc.step();
    const restored = await p.read();
    assert.equal(restored.series,sending.series);
    assert.equal(restored.joinedMs,2000);
    assert.equal(restored.sharingMs,1000);
    assert.equal(restored.network.upBps,null);
    p.advance();
    assert.equal((await p.read()).joinedMs,3000);
    p.events.emit('conference.left');
    p.room.joined = false;
    const left = await p.read();
    assert.equal(left.phase,'idle');
    assert.equal(left.joinedMs,null);
    assert.equal(left.network.sentBytes,null);
    p.room.joined = true;
    p.room.pc = pc(0,0);
    const next = await p.read();
    assert.notEqual(next.series,sending.series);
    assert.equal(next.joinedMs,0);
    assert.equal(next.network.sentBytes,0);
    p.advance();
    p.room.key = 'another';
    p.room.pc = pc(25);
    const other = await p.read();
    assert.equal(other.joinedMs,0);
    assert.equal(other.network.sentBytes,25);
    assert.notEqual(other.series,next.series);
});

test('one getStats supplies both receive rows and transport totals, with selected ICE and no raw data',async () => {
    const p = page(), link = p.room.pc;
    const raw = {id:'video',kind:'video'};
    const track = {getTrack:()=>raw,getVideoType:()=> 'camera',isAudioTrack:()=>false};
    p.room.peers.push({getId:()=> 'a',getDisplayName:()=>privateText,getTracks:()=>[track]});
    p.room.p2p = true;
    const first = await p.read();
    assert.equal(first.network.path,'P2P');
    assert.equal(first.network.type,'wifi');
    assert.equal(first.network.status,'live');
    assert.equal(first.network.upBps,null);
    assert.equal(first.network.sentBytes,100);
    assert.equal(first.network.receivedBytes,200);
    assert.equal(first.network.rttMs,12);
    assert.equal(first.network.availableUpBps,234567);
    assert.equal(first.network.availableDownBps,null);
    assert.equal(first.network.lossPct,null);
    assert.equal(first.participantCount,2);
    link.step();
    p.advance();
    const next = await p.state();
    assert.equal(link.calls,2);
    assert.equal(next.stats[0].kbps,8);
    const net = next.meetingStats.network;
    assert.equal(net.upBps,800);
    assert.equal(net.downBps,2400);
    assert.equal(net.sentBytes,200);
    assert.equal(net.receivedBytes,500);
    assert.equal(net.lossPct,2);
    assert.equal(net.jitterMs,17);
    assert.ok(!JSON.stringify(next.meetingStats).includes('private'));
    p.room.peers[0].getTracks = () => [track,track];
    p.advance();
    link.step(0,0);
    link.pair.currentRoundTripTime = 0;
    link.pair.availableIncomingBitrate = 0;
    const zero = (await p.read()).network;
    assert.equal(zero.rttMs,0);
    assert.equal(zero.upBps,0);
    assert.equal(zero.downBps,0);
    assert.equal(zero.sentBytes,200);
    assert.equal(zero.receivedBytes,500);
    assert.equal(zero.availableDownBps,0);
});

test('switch and return, replacement, rewind, multiple transports and changing selected pair',async () => {
    const p = page(), a = p.room.pc;
    p.room.p2p = false;
    assert.equal((await p.read()).network.path,'JVB');
    p.advance();
    const b = p.room.pc = pc(15,10);
    p.room.p2p = true;
    const switched = (await p.read()).network;
    assert.equal(switched.sentBytes,115);
    assert.equal(switched.upBps,null);
    p.advance();
    a.step(20,20);
    p.room.pc = a;
    const back = (await p.read()).network;
    assert.equal(back.sentBytes,135);
    assert.equal(back.upBps,null);
    p.advance();
    a.step(-115,100);
    const rewind = (await p.read()).network;
    assert.equal(rewind.upBps,null);
    assert.equal(rewind.downBps,800);
    assert.equal(rewind.sentBytes,135);
    p.advance();
    a.step(5);
    a.transport.selectedCandidatePairId = 'gone';
    const changed = (await p.read()).network;
    assert.equal(changed.upBps,null);
    assert.equal(changed.sentBytes,140);
    assert.equal(changed.rttMs,null);
    p.advance();
    b.step();
    p.room.pc = b;
    const two = { ...b.transport, id:'two', bytesSent:40, selectedCandidatePairId:'old' };
    b.report.set('two',two);
    const extra = (await p.read()).network;
    assert.equal(extra.sentBytes,280);
    assert.equal(extra.rttMs,null);
    p.advance();
    b.step();
    two.timestamp += 1000;
    two.bytesSent += 10;
    assert.equal((await p.read()).network.upBps,880);
});

test('unknown, failed, stale and offline reads never manufacture zero or reuse an old rate',async () => {
    const p = page(), link = p.room.pc;
    p.env.connection.type = privateText;
    p.room.pc = null;
    const none = (await p.read()).network;
    assert.equal(none.status,'unknown');
    assert.equal(none.sentBytes,null);
    assert.equal(none.type,null);
    p.room.pc = link;
    const getStats = link.getStats;
    link.getStats = () => { throw Error(privateText); };
    assert.equal((await p.read()).network.status,'unknown');
    link.getStats = getStats;
    await p.read();
    p.advance();
    const stale = (await p.read()).network;
    assert.equal(stale.status,'stale');
    assert.equal(stale.rttMs,null);
    assert.equal(stale.upBps,null);
    assert.equal(stale.sentBytes,100);
    p.advance();
    link.step();
    assert.equal((await p.read()).network.upBps,null);
    link.connectionState = 'disconnected';
    assert.equal((await p.read()).phase,'reconnecting');
    link.connectionState = 'connected';
    p.env.onLine = false;
    assert.equal((await p.read()).network.status,'offline');
    p.env.onLine = true;
    link.step();
    p.advance();
    assert.equal((await p.read()).network.upBps,null);
    link.step();
    p.advance();
    assert.equal((await p.read()).network.upBps,800);
    link.step();
    p.advance(20000);
    assert.equal((await p.read()).network.upBps,null);
});

test('late getStats from a replaced connection is discarded',async () => {
    const p = page(), old = p.room.pc;
    let release;
    old.getStats = () => new Promise(resolve => { release = resolve; });
    const read = p.read();
    await new Promise(resolve=>setImmediate(resolve));
    p.room.pc = pc(4,2);
    release(old.report);
    assert.equal((await read).network.sentBytes,null);
    assert.equal((await p.read()).network.sentBytes,4);
});

test('host preserves stopped shares, skips duplicates, carries explicit retry and resets on new call',async () => {
    const totals = createTotals();
    const p = page(), g = page();
    const main = await p.read(), share = await g.read();
    assert.equal(totals.update(main,main).total.sentBytes,100);
    assert.equal(totals.update(main,share).total.sentBytes,200);
    assert.equal(totals.update(main,share).total.sentBytes,200);
    p.room.pc.step();
    p.advance();
    g.room.pc.step(40,50);
    g.advance();
    const next = await p.read(), guest = await g.read();
    guest.sharingMs = 1000;
    const result = totals.update(next,guest);
    assert.equal(result.guest.network.upBps,320);
    assert.deepEqual(result.total,{upBps:1120,downBps:2800,sentBytes:340,receivedBytes:750,sharingMs:1000});
    const stopped = totals.update(next,null);
    assert.equal(stopped.guest,null);
    assert.equal(stopped.total.sentBytes,340);
    assert.equal(stopped.total.sharingMs,1000);
    assert.equal(stopped.total.upBps,800);
    assert.equal(totals.update(next,guest).total.sentBytes,340);
    const second = await page().read();
    const restarted = totals.update(next,second);
    assert.equal(restarted.total.sentBytes,440);
    assert.equal(restarted.total.upBps,null);
    const missed = totals.update();
    assert.equal(missed.network.status,'stale');
    assert.equal(missed.total.upBps,null);
    assert.equal(missed.total.sentBytes,440);
    totals.reconnect();
    assert.equal(totals.update({phase:'connecting'}).phase,'reconnecting');
    const fresh = await page().read();
    const retry = totals.update(fresh);
    assert.equal(retry.total.sentBytes,540);
    assert.equal(retry.joinedMs,1000);
    const left = totals.update({phase:'idle'});
    assert.equal(left.total.sentBytes,null);
    assert.equal(totals.update(main).total.sentBytes,100);
    assert.equal(totals.update(fresh).total.sentBytes,100);
    totals.reset();
    assert.equal(totals.update(),null);
});

test('aggregation only releases whitelisted values, even for a forged conference page',async () => {
    const totals = createTotals();
    const main = await page().read();
    Object.assign(main,{ link:privateText, isModerator:privateText, participantCount:-1, meetingMs:privateText });
    Object.assign(main.network,{ path:privateText, type:privateText, raw:privateText, rttMs:Infinity, downBps:-1 });
    const result = totals.update(main,{ ...main,series:main.series+1 });
    assert.ok(!JSON.stringify(result).includes('private'));
    assert.equal(result.network.rttMs,null);
    assert.equal(result.network.downBps,null);
    assert.equal(result.guest.network.type,null);
    assert.equal(result.isModerator,null);
    assert.equal(result.participantCount,null);
    assert.ok(!('series' in result));
});

test('new meeting rejects the previous Redux timestamp and clears retained guest totals',async () => {
    const p = page(), totals = createTotals();
    p.base.conferenceTimestamp = epoch - 45000;
    const start = await p.read();
    assert.equal(start.meetingMs,45000);
    totals.update(start,await page().read());
    p.room.key = 'replacement';
    p.room.pc = pc(10,20);
    p.advance();
    const next = totals.update(await p.read());
    assert.equal(next.meetingMs,null);
    assert.equal(next.total.receivedBytes,20);
    assert.equal(next.joinedMs,0);
    p.base.conferenceTimestamp = epoch;
    assert.equal((await p.read()).meetingMs,1000);
    p.room.joined = false;
    const left = await p.read();
    assert.equal(left.phase,'idle');
    assert.equal(left.network.receivedBytes,null);
    assert.equal(left.meetingMs,null);
});

test('a missing direction does not drop a baseline, create traffic or hide the other direction',async () => {
    const p = page(), link = p.room.pc;
    delete link.transport.bytesSent;
    assert.equal((await p.read()).network.sentBytes,null);
    link.step();
    link.transport.bytesSent = 75;
    p.advance();
    const first = (await p.read()).network;
    assert.equal(first.sentBytes,75);
    assert.equal(first.upBps,null);
    assert.equal(first.downBps,2400);
    link.step();
    link.transport.bytesSent = -1;
    p.advance();
    const missing = (await p.read()).network;
    assert.equal(missing.sentBytes,75);
    assert.equal(missing.upBps,null);
    assert.equal(missing.downBps,2400);
    link.step();
    link.transport.bytesSent = 250;
    p.advance();
    const restored = (await p.read()).network;
    assert.equal(restored.sentBytes,250);
    assert.equal(restored.upBps,null);
    link.step();
    p.advance();
    assert.equal((await p.read()).network.upBps,800);
});

test('getStats timeout is bounded and a late result cannot replace a newer sample',async t => {
    t.mock.timers.enable({apis:['setTimeout']});
    const p = page(), link = p.room.pc;
    const original = link.getStats;
    let release;
    link.getStats = () => new Promise(resolve => { release = resolve; });
    const pending = p.read();
    await new Promise(resolve=>setImmediate(resolve));
    t.mock.timers.tick(601);
    assert.equal((await pending).network.status,'unknown');
    link.getStats = original;
    p.advance();
    assert.equal((await p.read()).network.sentBytes,100);
    release(pc(5000).report);
    p.advance();
    link.step();
    const next = (await p.read()).network;
    assert.equal(next.sentBytes,200);
    assert.equal(next.upBps,800);
});

test('reused PC starts from a fresh baseline and late server evidence prevents combining two meetings',async () => {
    const p = page(), totals = createTotals();
    p.base.conferenceTimestamp = epoch - 45000;
    const original = await p.read();
    p.advance();
    p.room.key = 'next';
    p.room.pc.step();
    const fresh = await p.read();
    assert.equal(fresh.network.sentBytes,0);
    assert.equal(fresh.network.upBps,null);
    p.advance();
    p.room.pc.step(9,70);
    p.base.conferenceTimestamp = epoch;
    const confirmed = await p.read();
    assert.equal(confirmed.network.sentBytes,9);
    assert.equal(confirmed.network.downBps,560);
    assert.equal(totals.update(original,confirmed).guest,null);
    totals.reconnect();
    assert.equal(totals.update(fresh).total.sentBytes,100);
    assert.equal(totals.update(confirmed).total.sentBytes,9);
});

test('an unconfirmed intermediate room cannot make an old meeting clock current again',async () => {
    const p = page();
    p.base.conferenceTimestamp = epoch - 20000;
    assert.equal((await p.read()).meetingMs,20000);
    for (const key of ['next','last']) {
        p.room.key = key;
        p.advance();
        assert.equal((await p.read()).meetingMs,null);
    }
});

test('late timestamps discard only conflicting guest totals even after stop and explicit retry', async () => {
    const totals = createTotals();
    const main = await page().read(), guest = await page().read(), another = await page().read();
    guest.startedAtMs = epoch - 30000;
    another.startedAtMs = epoch - 20000;
    totals.update(main,guest);
    totals.update(main,another);
    assert.equal(totals.update(main,guest).total.sentBytes,300);
    assert.equal(totals.update(main).total.sentBytes,300);
    totals.reconnect();
    const retry = await page().read();
    retry.startedAtMs = another.startedAtMs;
    const verified = totals.update(retry);
    assert.equal(verified.total.sentBytes,300);
    assert.equal(verified.network.sentBytes,200);
    assert.equal(totals.update(retry,guest).guest,null);
    assert.equal(totals.update(retry,another).total.sentBytes,300);
    totals.reset();
    assert.equal(totals.update(retry).total.sentBytes,100);
});
