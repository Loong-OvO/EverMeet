const test = require('node:test');
const assert = require('node:assert/strict');
const {room,address} = require('../app/policy.cjs');
const {profile,guestAddress,guestMedia} = require('../app/capture/session.cjs');
const {preferences,target} = require('../app/share-audio.js');
const shareSender = require('../app/capture/sender.cjs');

test('only the preset and validated custom fields survive, corrupt values never arm a source', () => {
    const defaults = {preset:'auto',custom:{stereo:true,kbps:128}};
    for (const value of [undefined,null,{},[],{preset:'__proto__'},{preset:['hifi']},
        ...[23,257,'80',NaN,40.1,null,Infinity].map(kbps=>({preset:'custom',custom:{stereo:true,kbps}})),
        {preset:'custom',custom:{stereo:1,kbps:48}}]) assert.deepEqual(preferences(value),defaults);
    for (const kbps of [24,256]) {
        const custom = {kbps,stereo:false};
        const stored = preferences({preset:'hifi',device:'abc',custom:{...custom,token:'x'},tone:true});
        assert.deepEqual(stored,{preset:'hifi',custom});
        assert.deepEqual(target(stored),{preset:'hifi',stereo:true,kbps:160});
        assert.deepEqual(target({...stored,preset:'custom'}),{preset:'custom',stereo:false,kbps});
    }
    assert.deepEqual(target(),{preset:'auto',stereo:true});
    assert.deepEqual(target({preset:'balanced'}),{preset:'balanced',stereo:false,kbps:48});
});

test('guest hints are scoped to system sound, with no mic processing or main conference overrides', () => {
    const meeting = room('https://meet.invalid/Offline','Offline');
    const sound = {preset:'custom',custom:{stereo:false,kbps:64}};
    assert.ok(!address({...meeting,sound},false).includes('audioQuality'));
    assert.ok(!profile({sound,independent:false}).audio);
    for (const video of [true,false]) {
        const options = profile({video,systemAudio:true,sound});
        const params = new URLSearchParams(new URL(guestAddress(meeting,options)).hash.slice(1));
        assert.deepEqual(JSON.parse(params.get('config.audioQuality')),{stereo:false});
        assert.equal(params.get('config.disableInitialGUM'),'true');
        assert.equal(params.get('config.startSilent'),null);
        assert.equal(options.audio.kbps,64);
    }
    const silent = guestAddress(meeting,profile({sound}));
    assert.ok(!silent.includes('audioQuality') && silent.includes('startSilent=true'));
});

function setup() {
    const raw = {readyState:'live'};
    const encoding = {};
    const row = {type:'outbound-rtp',id:'a',kind:'audio',ssrc:1,codecId:'opus',bytesSent:0,timestamp:1000};
    const codec = {mimeType:'audio/opus',payloadType:111};
    const sender = {
        track:raw, getParameters:()=>({encodings:[{...encoding}]}),
        setParameters:async ({encodings})=>Object.assign(encoding,encodings[0]),
        getStats:async ()=>new Map([['a',row],['opus',codec]])
    };
    const transceiver = {sender,mid:'2',currentDirection:'sendrecv'};
    const pc = {getTransceivers:()=>[transceiver],currentRemoteDescription:{
        sdp:'m=audio 9 RTP/SAVPF 111\r\na=mid:1\r\na=fmtp:111 stereo=1\r\n'
            + 'm=audio 9 RTP/SAVPF 111\r\na=mid:2\r\na=fmtp:111 sprop-stereo=1;maxaveragebitrate=64000\r\n'
    }};
    const room = {getActivePeerConnection:()=>pc};
    return {room,pc,transceiver,sender,encoding,row,codec,sample:shareSender(()=>room,raw,{kbps:128})};
}

test('outbound rate follows the exact audio sender and remote mid, never raises a stricter limit',async () => {
    const {sample,encoding,row,pc,codec} = setup();
    const first = await sample();
    assert.equal(first.stereo,false);
    assert.equal(first.kbps,undefined);
    assert.equal(first.cap,undefined);
    assert.equal(encoding.maxBitrate,64000);
    row.timestamp+=1000;
    row.bytesSent+=6000;
    assert.deepEqual(await sample(),{cap:64000,peerLimit:64000,kbps:48,stereo:false});
    encoding.maxBitrate=32000;
    pc.currentRemoteDescription.sdp+='a=recvonly\r\n';
    codec.mimeType='audio/PCMU';
    assert.deepEqual(await sample(),{cap:32000});
    assert.equal(encoding.maxBitrate,32000);
    pc.connectionState='disconnected';
    assert.equal(await sample(),undefined);
    pc.connectionState='connected';
    row.timestamp+=1000;
    assert.equal((await sample()).kbps,undefined);
});

test('a failed cap, stopped track, replacement and stale reports cannot imply success',async () => {
    const {sample,sender,encoding,transceiver,pc} = setup();
    sender.setParameters=async()=>{throw Error('unsupported');};
    await sample();
    assert.equal((await sample()).cap,undefined);
    transceiver.currentDirection='recvonly';
    assert.equal(await sample(),undefined);
    transceiver.currentDirection='sendonly';
    sender.getStats=async()=>{pc.getTransceivers=()=>[];return new Map();};
    assert.equal(await sample(),undefined);
    pc.getTransceivers=()=>[transceiver];
    sender.track={readyState:'live'};
    assert.equal(await sample(),undefined);
    assert.equal(encoding.maxBitrate,undefined);
    const live = {output:{kbps:0,cap:-1,peerLimit:'bad',stereo:true,other:'ignored'}};
    assert.deepEqual(guestMedia({shareAudioSender:true},live,false,true).audioOutput,{kbps:0,stereo:true});
    assert.equal(guestMedia({shareAudioSender:true,shareAudioBlocked:true},live,false,true).audioOutput,undefined);
    assert.equal(guestMedia({shareAudioSender:true},live,false,false).audioOutput,undefined);
});
