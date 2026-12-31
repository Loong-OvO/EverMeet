const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const attach = require('../app/bridge.cjs');
const createMedia = require('../app/media.cjs');
const { bindings, preset } = require('../app/control.cjs');
const { room, address } = require('../app/policy.cjs');

const token = '00000000-0000-4000-8000-000000000001';
function endpoint(id, peers = []) {
    const events = new EventEmitter();
    let link, stops = 0;
    const room = {
        isJoined:()=>true, myUserId:()=>id, getParticipants:()=>peers, getLocalTracks:()=>[],
        getLocalParticipantProperty:()=>link,
        setLocalParticipantProperty:(key, value) => { assert.equal(key,'plusShare'); link = value; },
        addEventListener:events.on.bind(events), removeEventListener:events.off.bind(events)
    };
    const participant = {
        getId:()=>id, getProperty:()=>link, getDisplayName:()=> '同名', getTracks:()=>[]
    };
    const window = {
        APP:{ conference:{ _room:room, isLocalAudioMuted:()=>true, isLocalVideoMuted:()=>true } },
        plusShare(cmd) { if (cmd === 'stop') stops++; return {}; }
    };
    vm.runInNewContext('(' + attach + ')({},' + createMedia + ')',
        { window, navigator:{mediaDevices:{}}, performance, clearTimeout, setTimeout });
    return { room, participant, events, window, call:window.plusCall, stops:()=>stops, peers };
}

test('pre-navigation guest options keep GUM disabled and allow RTP only on an explicit audio profile', () => {
    const url = address(room('https://meet.invalid/study','A+B & 同学'),true);
    for (const mode of ['document','balanced','cinema','game','custom']) {
        for (const tone of [true,false]) {
            const profile = preset({ mode,tone,width:800,height:600,fps:16 });
            const target = new URL(attach.guestAddress(url,profile));
            const args = new URLSearchParams(target.hash.slice(1));
            assert.equal(target.pathname,'/study');
            assert.equal(args.get('config.startSilent'),tone ? null : 'true');
            for (const key of ['disableInitialGUM','startWithAudioMuted','startWithVideoMuted']) {
                assert.equal(args.get('config.' + key),'true');
            }
            assert.equal(JSON.parse(args.get('config.desktopSharingFrameRate')).max,profile.fps);
            assert.equal(JSON.parse(args.get('userInfo.displayName')), 'A+B & 同学（共享）');
        }
    }
});

test('two same-name owner/guest pairs and a copied property stay separate, stop invalidates cached presence', async () => {
    const all = ['a','b','g1','g2','copy'].map(id => endpoint(id));
    const [a,b,g1,g2,copy] = all;
    for (const page of all) page.peers.push(...all.filter(p => p !== page).map(p => p.participant));
    const observer = endpoint('observer',all.map(p => p.participant));
    await a.call('bind','1:owner:g1:' + token);
    await b.call('bind','1:owner:g2:' + token);
    await copy.call('bind','1:guest:a:' + token);
    assert.equal((await a.call('state')).bindingConfirmed,false);
    assert.deepEqual(bindings((await observer.call('state')).members),{});
    await g1.call('bind','1:guest:a:' + token);
    await g2.call('bind','1:guest:b:' + token);
    for (const p of [a,b,g1,g2]) assert.equal((await p.call('state')).bindingConfirmed,true);
    assert.deepEqual(bindings((await observer.call('state')).members),{g1:'a',g2:'b'});
    await a.call('bind','');
    assert.equal(a.participant.getProperty(),'');
    assert.equal((await g1.call('state')).joined,false);
    assert.equal(g1.stops(),1);
    assert.deepEqual(bindings((await observer.call('state')).members),{g2:'b'});
    assert.equal((await b.call('state')).bindingConfirmed,true);
    await assert.rejects(a.call('bind','1:owner:a:' + token));
    await assert.rejects(a.call('bind','2:owner:g1:' + token));
});

test('interruption between polls, kick, partner leave and identity change require fresh confirmation', async () => {
    for (const event of ['connectionInterrupted','kicked','left','failed','userLeft','participant_property_changed','new-id']) {
        const a = endpoint('a');
        const guest = endpoint('g',[a.participant]);
        a.peers.push(guest.participant);
        await a.call('bind','1:owner:g:' + token);
        await guest.call('bind','1:guest:a:' + token);
        assert.equal((await guest.call('state')).bindingConfirmed,true);
        if (event === 'new-id') guest.room.myUserId = () => 'g2';
        else if (event === 'participant_property_changed') {
            guest.events.emit('conference.' + event,a.participant,'plusShare',a.participant.getProperty(),'');
        } else guest.events.emit('conference.' + event,'a');
        assert.equal((await guest.call('state')).joined,false);
        assert.equal(guest.stops(),1);
        assert.equal(guest.participant.getProperty(),'');
        assert.equal(guest.events.eventNames().length,0);
        assert.equal((await guest.call('state')).bindingConfirmed,false);
        await assert.rejects(guest.call('bind','1:guest:a:' + token));
        const fresh = token.slice(0,-1) + '2';
        await a.call('bind','');
        await a.call('bind','1:owner:' + guest.room.myUserId() + ':' + fresh);
        await guest.call('bind','1:guest:a:' + fresh);
        assert.equal((await guest.call('state')).bindingConfirmed,true);
    }
});

test('guest checks negotiated sender, rejects startSilent and never applies capture gain twice', async () => {
    const a = endpoint('a'), g = endpoint('g',[a.participant]);
    const raw = {readyState:'live'};
    const audio = { getTrack:()=>raw, isMuted:()=>false, setEffect:()=>assert.fail('double gain') };
    const video = { getVideoType:()=> 'desktop', isMuted:()=>false,
        getTrack:()=>({getConstraints:()=>({frameRate:{max:24}})}) };
    let volume = 1, fps, direction = 'inactive';
    g.window.APP.store = {getState:()=>({'features/screen-share':{desktopAudioTrack:audio}})};
    g.window.plusShare = (cmd,v) => { if (cmd === 'gain') volume = v; return {volume}; };
    g.room.getLocalTracks = () => [audio,video];
    g.room.getLocalAudioTrack = () => audio;
    g.room.setDesktopSharingFrameRate = value => { fps = value; return true; };
    g.room.getActivePeerConnection = () => ({peerconnection:{ getTransceivers:()=>[{
        currentDirection:direction, sender:{track:raw,getParameters:()=>({encodings:[{active:true}]})}
    }] }});
    await g.call('bind','1:guest:a:' + token);
    await assert.rejects(g.call('shareGain',0));
    await a.call('bind','1:owner:g:' + token);
    g.room.options = { config:{startSilent:true} };
    assert.equal((await g.call('state')).shareAudioBlocked,true);
    await assert.rejects(g.call('shareGain',0));
    g.room.options.config.startSilent = false;
    assert.equal((await g.call('state')).shareAudioSender,false);
    direction = 'sendonly';
    await g.call('shareGain',.35);
    const state = await g.call('state');
    assert.equal(state.guestGain,.35);
    assert.equal(state.shareAudioSender,true);
    assert.equal(fps,24);
    await assert.rejects(g.call('shareGain',NaN));
    await assert.rejects(g.call('gain',1));
});

test('receiver handles duplicate attachment, React volume writes, element reuse, duck recovery and room change', async t => {
    t.mock.timers.enable({apis:['setTimeout']});
    const media = createMedia(), room = {};
    function element() {
        const el = new EventTarget();
        el.volume = .8;
        return el;
    }
    const first = element(), duplicate = element(), voice = element(), own = element();
    const member = (id, ...containers) => ({getId:()=>id,
        getTracks:()=>[{containers,isAudioTrack:()=>true,isMuted:()=>false}]});
    const participants = [member('s',first,duplicate),member('v',voice),member('self',own)];
    media.tick(room,participants,{s:'v'},'self');
    assert.equal(duplicate.volume,0);
    assert.equal(own.volume,0);
    await media.handle(room,'receive',{id:'v',value:.5});
    assert.equal(voice.volume,.4);
    voice.volume = .6;
    voice.dispatchEvent(new Event('volumechange'));
    assert.equal(voice.volume,.3);
    await assert.rejects(media.handle(room,'receive',{id:'v',value:1.2}));
    await assert.rejects(media.handle(room,'receive',{id:'unknown',value:0}));
    await media.handle(room,'duck',true);
    media.speaking('s',.9);
    assert.equal(first.volume,.8);
    media.speaking('v',.2);
    assert.ok(first.volume < .8 && first.volume > .2);
    for (let i=0;i<25;i++) t.mock.timers.tick(32);
    assert.equal(first.volume,.2);
    await media.handle(room,'duck',false);
    for (let i=0;i<25;i++) t.mock.timers.tick(32);
    assert.equal(first.volume,.8);
    media.tick(room,[member('other',voice)],{});
    assert.equal(voice.volume,.6);
    assert.equal(duplicate.volume,.8);
    assert.equal(own.volume,.8);
    assert.equal(media.level('v'),1);
    await media.handle(room,'receive',{id:'other',value:0});
    media.enter({});
    assert.equal(voice.volume,.6);
    assert.equal(media.level('other'),1);
});

test('stats use selected ICE, real frame deltas and reset on remap, PC replacement and counter rewind', async () => {
    const media = createMedia();
    const raw = {kind:'video',id:'identifier'};
    const track = {getTrack:()=>raw,getSsrc:()=>7,getVideoType:()=> 'desktop'};
    const samples = [{id:'one',track}];
    const s = {id:'in',type:'inbound-rtp',kind:'video',ssrc:7,transportId:'tr',timestamp:10,
        bytesReceived:100,framesDecoded:9,frameWidth:640,frameHeight:360};
    const pc = {peerconnection:{},getStats:async()=>new Map([['in',s],['tr',{selectedCandidatePairId:'ok'}],
        ['other',{type:'candidate-pair',nominated:true,state:'succeeded',currentRoundTripTime:1}],
        ['ok',{type:'candidate-pair',currentRoundTripTime:.012}]])};
    const read = async () => (await media.stats({getActivePeerConnection:()=>pc},samples))[0];
    assert.equal((await read()).fps,undefined);
    s.timestamp += 500; s.framesDecoded += 9; s.bytesReceived += 12500;
    const next = await read();
    assert.equal(next.kbps,200);
    assert.equal(next.fps,18);
    assert.equal(next.lost,undefined);
    assert.equal(next.rtt,12);
    s.timestamp += 500; samples[0].id = 'two';
    assert.equal((await read()).kbps,undefined);
    s.timestamp += 500; pc.peerconnection = {};
    assert.equal((await read()).kbps,undefined);
    s.timestamp += 500; s.bytesReceived = 1;
    assert.equal((await read()).kbps,undefined);
    samples.push({id:'other',track:{getTrack:()=>({id:'other'}),getSsrc:()=>8}});
    s.trackIdentifier = 'other';
    assert.equal(await read(),undefined);
});

test('losing the guest between polls revokes only that binding and preserves the main mix', async () => {
    const peer = endpoint('b'), g = endpoint('g'), a = endpoint('a',[g.participant,peer.participant]);
    await a.call('bind','1:owner:g:' + token);
    await g.call('bind','1:guest:a:' + token);
    assert.equal((await a.call('state')).bindingConfirmed,true);
    await a.call('mix',{owners:{g:'a'},self:'g'});
    await a.call('receive',{id:'b',value:.4});
    a.events.emit('conference.userLeft','g');
    const state = await a.call('state');
    assert.equal(state.joined,true);
    assert.equal(state.bindingConfirmed,false);
    assert.equal(state.members[0].link,undefined);
    assert.equal(state.members[1].receive,.4);
    await assert.rejects(a.call('bind','1:owner:g:' + token));
});

test('unknown effects are left untouched and unavailable as gain controls', async () => {
    const a = endpoint('a');
    const effect = {node:{gain:{value:.8}}};
    const track = {_streamEffect:effect,isMuted:()=>false,setEffect:()=>assert.fail('replace effect')};
    a.window.APP.conference.isLocalAudioMuted = () => false;
    a.room.getLocalAudioTrack = () => track;
    assert.equal((await a.call('state')).micGainAvailable,false);
    await assert.rejects(a.call('gain',1.2),/incompatible/);
    assert.equal(track._streamEffect,effect);
    assert.equal(effect.node.gain.value,.8);
});

test('preflight labels apply once per device and cannot redirect explicit or ambiguous choices', async () => {
    const devices = {
        enumerateDevices:async () => [
            {kind:'audioinput', deviceId:'external', label:'USB'},
            {kind:'audioinput', deviceId:'builtin', label:'Built-in'},
            {kind:'videoinput', deviceId:'cam1', label:'Camera'},
            {kind:'videoinput', deviceId:'cam2', label:'Camera'}
        ]
    };
    let stopped = 0;
    devices.getUserMedia = async constraints => {
        const kind = constraints.audio ? 'audio' : 'video';
        const id = constraints[kind]?.deviceId?.exact || 'builtin';
        return { id, getTracks:() => [{ kind, getSettings:() => ({deviceId:id}), stop:() => stopped++ }] };
    };
    const room = {
        isJoined:()=>true, myUserId:()=> 'self', getLocalTracks:()=>[],
        getLocalAudioTrack:()=>({getDeviceId:()=> 'builtin'})
    };
    const client = { _room:room, onAudioDeviceChanged:id => devices.getUserMedia({audio:{deviceId:{exact:id}}}) };
    const window = { APP:{conference:client} };
    vm.runInNewContext('(' + attach + ')({audioinput:"USB",videoinput:"Camera"},' + createMedia + ')',
        { window, document:{querySelector:()=>null,addEventListener(){},removeEventListener(){}}, navigator:{mediaDevices:devices}, performance, clearTimeout, setTimeout });
    assert.equal((await devices.getUserMedia({audio:true})).id,'external');
    assert.equal(stopped,1);
    assert.equal((await devices.getUserMedia({video:true})).id,'builtin');
    await window.plusCall('device',{kind:'audioinput',id:'builtin'});
    assert.equal(stopped,1);
    assert.equal((await window.plusCall('devices')).find(d=>d.selected).id,'builtin');
    assert.equal((await devices.getUserMedia({audio:true})).id,'builtin');
    assert.equal(stopped,1);
});

test('only a live peer connection with explicit transport information reports P2P or JVB',async () => {
    const primary = endpoint('p');
    primary.room.isP2PActive = () => true;
    assert.equal((await primary.call('state')).transport, undefined);
    primary.room.getActivePeerConnection = () => ({});
    assert.equal((await primary.call('state')).transport, 'P2P');
    primary.room.isP2PActive = () => false;
    assert.equal((await primary.call('state')).transport, 'JVB');
});

test('playback defaults persist across sessions, manual share volume follows only the same confirmed owner', async () => {
    const media = createMedia();
    const member = id => ({ getId:()=>id, getDisplayName:()=> '同名', getTracks:()=>[] });
    const room = {}, first = member('one'), second = member('two'), old = member('g'), next = member('otherGuest');
    const prefs = { voice:.72, share:.36, attenuation:.25, duck:true };
    await media.handle(room,'preferences',prefs);
    media.tick(room,[first,second,old],{g:'one'});
    const request = { id:'g', value:.2, identity:media.identity(old), owner:'one' };
    await media.handle(room,'receive',request);
    assert.equal(media.level('one'),.72);
    assert.equal(media.level('g'),.2);
    media.forget('g');
    media.tick(room,[first,second,next],{otherGuest:'one'});
    assert.equal(media.level('otherGuest'),.2);
    media.tick(room,[first,second,old],{g:'two'});
    assert.equal(media.level('g'),.36);
    await assert.rejects(media.handle(room,'receive',request));
    media.tick(room,[member('one'),second,next],{otherGuest:'one'});
    assert.equal(media.level('otherGuest'),.36);
    await media.handle(room,'receive',{id:'two',value:0});
    await media.handle(room,'preferences',{...prefs,reset:true});
    assert.equal(media.level('two'),.72);
    await media.handle(room,'receive',{id:'two',value:0});
    media.tick({},[second],{});
    assert.equal(media.level('two'),.72);
    await assert.rejects(media.handle(room,'preferences',{...prefs,share:NaN}));
});

test('a lost report, ambiguous identity or transport switch never borrows old counters', async () => {
    const media = createMedia();
    const stat = { id:'s', type:'inbound-rtp',trackIdentifier:'t',kind:'video',timestamp:0,bytesReceived:100 };
    const report = new Map([['s',stat],...[1,2].map(i=>[String(i),{
        type:'candidate-pair',state:'succeeded',nominated:true,currentRoundTripTime:i }])]);
    const track = { getTrack:()=>({id:'t',kind:'video'}) };
    const tracks = [{id:'a',track}];
    let pc = {getStats:async()=>report};
    const room = {getActivePeerConnection:()=>pc};
    const read = () => media.stats(room,tracks);
    assert.equal((await read())[0].rtt,undefined);
    stat.timestamp += 1000;
    assert.equal((await read())[0].kbps,0);
    pc.getStats = async () => { throw Error('gone'); };
    assert.deepEqual(await read(),[]);
    pc.getStats = async()=>report;
    stat.timestamp += 1000;
    assert.equal((await read())[0].kbps,undefined);
    let resolve;
    pc.getStats = () => new Promise(r=>{resolve=r;});
    const late = read();
    pc = {getStats:async()=>report};
    resolve(report);
    assert.deepEqual(await late,[]);
    assert.equal((await read())[0].fps,undefined);
    tracks.push({id:'b',track});
    assert.deepEqual(await read(),[]);
    pc.connectionState='disconnected';
    assert.deepEqual(await read(),[]);
});

test('regular share requires the web desktop action, never toggles unrelated shortcuts or an active desktop', async () => {
    const primary = endpoint('local');
    const shortcut = {helpDescription:'other',handler:()=>assert.fail('unexpected shortcut')};
    primary.window.APP.store = {getState:()=>({'features/keyboard-shortcuts':{shortcuts:new Map([['D',shortcut]])}})};
    await assert.rejects(primary.call('primaryShare'),/no desktop action/);
    let calls = 0;
    shortcut.helpDescription = 'keyboardShortcuts.toggleScreensharing';
    shortcut.handler = () => { calls++; };
    await primary.call('primaryShare');
    primary.room.getLocalTracks = () => [{getVideoType:()=> 'desktop',isMuted:()=>false}];
    await assert.rejects(primary.call('primaryShare'),/no desktop action/);
    assert.equal(calls,1);
});

test('a stale screen button cannot follow an endpoint to a different member or owner', async () => {
    const mix = createMedia();
    const member = {getId:()=> 'guest',getTracks:()=>[]};
    const room = {getParticipantById:()=>member};
    mix.tick(room,[member],{guest:'owner'});
    const data = {id:'guest',identity:mix.identity(member),owner:'old'};
    for (const command of ['watch','pop','detach']) {
        await assert.rejects(mix.handle(room,command,data),/source changed/);
        await assert.rejects(mix.handle(room,command,{...data,owner:'owner',identity:0}),/source changed/);
    }
});
