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
    const target = room(origin + '/team/room', 'A & B "同学"');
    const main = new URL(address(target, false));
    const share = new URL(address(target, true));
    assert.equal(main.pathname, share.pathname);
    const config = new URLSearchParams(share.hash.slice(1));
    assert.equal(JSON.parse(config.get('userInfo.displayName')), target.name + ' · 共享');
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
