const test = require('node:test');
const assert = require('node:assert/strict');
const { room, address, sameOrigin, canCapture } = require('../app/policy.cjs');
const origin = 'https://meet.example.org';

test('only HTTPS room links without secrets or URL overrides', () => {
    for (const link of ['http://meet.example.org/r', 'file:///r', 'javascript:alert(1)', origin,
        origin + '/r?jwt=secret', origin + '/r#config.x=1', origin + '/a%2fb', 'https://user@example.org/r']) {
        assert.throws(() => room(link, 'test'));
    }
    assert.throws(() => room(origin + '/r', ' '));
});

test('independent guest joins the same room with safe fragment values', () => {
    const target = room(origin + '/team/room', 'A & B "同学·甲" 1.5');
    const main = new URL(address(target, false));
    const share = new URL(address(target, true));
    assert.equal(main.pathname, share.pathname);
    assert.equal(JSON.parse(new URLSearchParams(main.hash.slice(1)).get('userInfo.displayName')),target.name);
    const config = new URLSearchParams(share.hash.slice(1));
    assert.equal(JSON.parse(config.get('userInfo.displayName')), target.name + '（共享）');
    assert.equal(config.get('config.startSilent'), 'true');
    assert.equal(main.hash.includes('startSilent'), false);
    assert.equal(share.search, '');
});

test('reject origin confusion, non-web schemes and cross-port access', () => {
    assert.ok(sameOrigin(origin + '/room', origin));
    for (const input of [origin + '.example.com', origin + ':444', 'blob:' + origin + '/r', 'about:blank', undefined]) {
        assert.equal(sameOrigin(input, origin), false);
    }
});

test('only primary main frame can request camera and microphone approval', () => {
    const details = { isMainFrame: true, mediaTypes: ['audio', 'video'] };
    assert.equal(canCapture(false, 'media', details), true);
    assert.equal(canCapture(true, 'media', details), false);
    assert.equal(canCapture(false, 'media', { ...details, isMainFrame: false }), false);
    assert.equal(canCapture(false, 'media', { ...details, mediaTypes: ['other'] }), false);
    assert.equal(canCapture(false, 'geolocation', details), false);
});

test('recent list needs opt in and excludes complex routes and credentials', () => {
    const { recentRoom } = require('../app/control.cjs');
    const simple = room(origin + '/Team', 'A');
    assert.equal(recentRoom(simple), undefined);
    assert.deepEqual(recentRoom({ ...simple, remember:true, devices:{ audio:'private' } }), { href:simple.href, name:'A' });
    assert.equal(recentRoom({ ...room(origin + '/tenant/secret', 'A'), remember:true }), undefined);
});

test('binding requires mutual roles, session and endpoint IDs, even with identical names', () => {
    const { bindings } = require('../app/control.cjs');
    const token = '00000000-0000-4000-8000-000000000001';
    const owner = { id:'a', name:'same', link:'1:owner:b:' + token };
    const guest = { id:'b', name:'same', link:'1:guest:a:' + token };
    const copy = { ...guest, id:'c' };
    assert.deepEqual(bindings([owner,guest,copy]), { b:'a' });
    for (const link of ['', '2:guest:a:' + token, guest.link + '1', guest.link + ':x']) {
        assert.deepEqual(bindings([owner,{...guest,link}]), {});
    }
    assert.deepEqual(bindings([guest]), {});
});

test('custom capture is bounded and only explicit diagnostics enable tone', () => {
    const { preset } = require('../app/control.cjs');
    assert.equal(preset().tone,false);
    assert.equal(preset({mode:'game'}).fps,60);
    assert.equal(preset({mode:'document'}).width,2560);
    assert.equal(preset({mode:'cinema'}).fps,24);
    assert.equal(preset({mode:'custom',width:800,height:600,fps:12,tone:true}).tone,true);
    assert.throws(() => preset({mode:'custom',width:800,height:600,fps:9999}));
});

test('native stats mapping uses deltas, missing data remains absent and ignores unrelated tracks', async () => {
    const mix = require('../app/media.cjs')();
    const row = {type:'inbound-rtp',id:'v',trackIdentifier:'selected',kind:'video',timestamp:1000,bytesReceived:12};
    const room = { getActivePeerConnection: () => ({getStats: async () => new Map([
        ['v',row],['other',{...row,id:'unused',trackIdentifier:'abc'}]
    ])}) };
    const streams = [{id:'endpoint',track:{ getTrack:()=>({id:'selected'}),getVideoType:()=> 'desktop' }}];
    const initial = await mix.stats(room,streams);
    assert.equal(initial.length,1);
    assert.equal(initial[0].kbps,undefined);
    assert.equal(initial[0].rtt,undefined);
    row.timestamp += 1000; row.bytesReceived += 125000;
    // The real RTCStatsReport returns new objects per sample.
    const next = { getActivePeerConnection: () => ({ getStats: async () => new Map([['v',{...row,timestamp:3000,bytesReceived:250012}]]) }) };
    assert.equal((await mix.stats(next,streams))[0].kbps,1000);
});

test('receiver levels target the bound element and restore previous volume after removal', async () => {
    const mix = require('../app/media.cjs')();
    const audio = { volume:.7 };
    const member = { getId:()=> 'e1', getTracks:()=>[{isAudioTrack:()=>true,containers:[audio]}] };
    const room = {};
    mix.tick(room,[member],{});
    await mix.handle(room,'receive',{ id:'e1',value:0 });
    mix.tick(room,[member],{});
    assert.equal(audio.volume,0);
    mix.tick(room,[],{});
    assert.equal(audio.volume,.7);
});

test('feedback diagnostics distinguish stereo, remote return, missing signals and downmix', () => {
    const measure = require('../app/isolation.js');
    const rate = 48000;
    const wave = (hz,leak = 0) => Float32Array.from({length:rate},(_,i) =>
        .04*Math.sin(2*Math.PI*hz*i/rate) + leak*Math.sin(2*Math.PI*1370*i/rate));
    const a = wave(440), b = wave(880);
    assert.equal(measure(a,b,rate).result,'clear');
    assert.equal(measure(wave(440,.003),b,rate).result,'feedback');
    assert.equal(measure(a,a,rate).result,'missing');
    const mix = a.map((v,i) => v+b[i]);
    assert.equal(measure(mix,mix,rate).result,'mono');
    assert.throws(()=>measure(a,b.slice(1),rate));
});

test('link normalization rejects missing slashes, embedded credentials and oversized rooms', () => {
    for (const url of ['https:example.org/room', 'https://@example.org/r', 'https://example.org/'+'a'.repeat(2100)]) {
        assert.throws(() => room(url,'Test'));
    }
});
