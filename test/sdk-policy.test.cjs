const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { trustedSites, roomName, authorization, hosts } = require('../app/sdk/policy.cjs');
const { room } = require('../app/policy.cjs');
const target = room('https://meet.invalid:443/Study','小禾');

test('trust stores only exact canonical HTTPS origins and survives restart and revocation',t => {
    fs.mkdirSync('out',{recursive:true});
    const dir = fs.mkdtempSync('out/sites-');
    t.after(()=>fs.rmSync(dir,{recursive:true}));
    const file = dir+'/sites';
    const sites = trustedSites(file);
    assert.equal(sites.has(target.origin),false);
    sites.set(target.origin,true);
    const next = trustedSites(file);
    assert.ok(next.has(room('https://meet.invalid/Other','另一个').origin));
    for (const origin of ['https://meet.invalid:444','https://sub.meet.invalid','https://invalid',
        'http://meet.invalid','https://user@meet.invalid','https://meet.invalid.']) assert.ok(!next.has(origin));
    assert.deepEqual(JSON.parse(fs.readFileSync(file)),['https://meet.invalid']);
    assert.throws(()=>next.set(target.href,true));
    next.set(target.origin,false);
    assert.deepEqual(trustedSites(file).list(),[]);
    fs.writeFileSync(file,'malformed');
    assert.deepEqual(trustedSites(file).list(),[]);
});

test('configuration is inert data and cannot change transport destinations',() => {
    assert.deepEqual(hosts("config.hosts.domain = 'meet.jitsi';\nconfig.hosts.muc = 'muc.' + subdomain + 'meet.jitsi';\nconfig.hosts.focus = trigger();",'invalid'),
        {domain:'meet.jitsi',muc:'muc.meet.jitsi'});
    assert.deepEqual(hosts("domain: 'untrusted.invalid/path',\nwebsocket: 'wss://other.invalid'",'example.org'),
        {domain:'example.org',muc:'conference.example.org'});
    assert.throws(()=>roomName(room('https://meet.invalid/tenant/Room','A')));
});

const endpoint = target.origin+'/jitsi-openid/callback';
const callback = endpoint+'?state=example&code=fixture';
const challenge = 'https://login.invalid/start?response_type=code&client_id=demo&state=example&redirect_uri='+encodeURIComponent(endpoint);
function grant(fields) {
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    return target.href+'?jwt='+encode({alg:'HS256'})+'.'+encode({room:'Study',exp:Math.floor(Date.now()/1000)+100,iss:'jitsi',aud:'jitsi',...fields})+'.fixture#config.prejoinConfig.enabled=false';
}
function started() {
    const gate = authorization(target);
    assert.ok(gate.allow(gate.start));
    assert.equal(JSON.parse(new URL(gate.start).searchParams.get('state')).electron,undefined);
    assert.equal(gate.begin(challenge),'https://login.invalid');
    assert.ok(gate.allow(challenge));
    return gate;
}
test('bridge redirect is one shot, scoped to the original HTTPS callback, login and room',() => {
    const gate = started();
    assert.throws(()=>gate.finish(callback,grant()));
    assert.ok(gate.allow(callback));
    assert.throws(()=>gate.finish(callback.replace('code=fixture','code=other'),grant()));
    const valid = grant();
    assert.equal(gate.finish(callback,valid),new URL(valid).searchParams.get('jwt'));
    assert.throws(()=>gate.finish(callback,grant()));
    assert.throws(()=>authorization(target).begin(challenge.replace('meet.invalid','other.invalid')));
    for (const input of [callback+'&state=example',callback.replace('example','other'),callback.replace('meet.','other.'),
        'jitsi-meet://meet.invalid/Study',grant(),'https://login.invalid@other.invalid/login']) {
        let allowed;
        try { allowed = started().allow(input); } catch { allowed = false; }
        assert.ok(!allowed);
    }
    for (const input of [grant({exp:0}),grant({room:'*'}),grant({aud:'other'}),grant().replace('Study','Other'),
        grant().replace('meet.invalid','other.invalid'),grant().replace('?jwt','?jwt=x&jwt'),grant().replace('https:','http:')]) {
        const bad = started();
        assert.ok(bad.allow(callback));
        assert.throws(()=>bad.finish(callback,input));
    }
});

test('each authentication has a fresh initiation and rejects a stale IdP callback',()=>{
    const old = started();
    const next = authorization(target);
    assert.notEqual(old.start,next.start);
    next.begin(challenge.replace('state=example','state=next'));
    assert.ok(!next.allow(callback));
    assert.ok(next.allow(callback.replace('state=example','state=next')));
});
