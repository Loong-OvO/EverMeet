const test = require('node:test');
const assert = require('node:assert/strict');
const { transport } = require('../app/sdk/transport.cjs');

function context() {
    const controller = new AbortController();
    const state = { posts:0 };
    const grant = 'synthetic.fixture.value';
    const pipe = transport({origin:'https://meet.invalid'},'Study',controller.signal,async (endpoint,signal,body)=>{
        state.posts++;
        state.endpoint = endpoint;
        state.match = endpoint.searchParams.get('token') === grant && body.toString().includes(grant);
        return state.response ?? '<body xmlns="http://jabber.org/protocol/httpbind" sid="first">'+grant+'</body>';
    });
    const ref = pipe.authorize(grant,{domain:'meet.invalid',muc:'conference.meet.invalid'});
    const xml = '<body sid="first" xmlns="http://jabber.org/protocol/httpbind"><iq xmlns="jabber:client" type="set" to="focus.meet.invalid"><conference xmlns="http://jitsi.org/protocol/focus" room="study@conference.meet.invalid" token="'+ref+'"/></iq></body>';
    const post = text=>pipe.post(Buffer.from(text),'?token='+ref);
    return {controller,state,pipe,ref,xml,post,grant};
}
test('only the expected room and focus can use a live connection grant',async()=>{
    const {controller,state,pipe,ref,xml,post,grant} = context();
    assert.ok(ref && ref !== grant);
    await assert.rejects(pipe.post(Buffer.from(xml),''));
    const hello = '<body xmlns="http://jabber.org/protocol/httpbind" to="meet.invalid"/>';
    await assert.rejects(post(hello.replace('meet.invalid','guest.invalid')));
    await assert.rejects(post(xml));
    assert.equal(state.posts,0);
    await post(hello);
    await assert.rejects(post(hello));
    await assert.rejects(post(xml.replace('first','other')));
    await assert.rejects(post(xml.replace(/<iq.*<\/iq>/,'<presence to="other@conference.meet.invalid/user"/>')));
    for (const bad of [xml.replace('study','else'),xml.replace('focus.meet','other.meet'),
        xml.replace(ref,'other'),xml.replace('protocol/focus','protocol/other'),
        xml.replace('type="set"','type="result"'),xml.replace('conference ','message '),
        xml.replace('token=','other='),xml.replace('token="'+ref+'"','')]) {
        await assert.rejects(post(bad));
    }
    assert.equal(state.posts,1);
    const result = await post(xml);
    assert.ok(state.match);
    assert.ok(!(await result.text()).includes(grant));
    controller.abort();
    assert.ok(!state.endpoint.searchParams.has('token'));
    await assert.rejects(post(xml));
    assert.equal(state.posts,2);
});

test('host responses may omit but never replace the session or echo an encoded credential',async()=>{
    const {post,xml,state,grant,ref} = context();
    const body = '<body xmlns="http://jabber.org/protocol/httpbind"';
    await post(body+' to="meet.invalid"/>');
    state.response = body+' sid="other"/>';
    await assert.rejects(post(xml),/BOSH_RESPONSE/);
    state.response = body+'><iq token="'+grant.replaceAll('.','&#46;')+'"/></body>';
    const result = await (await post(xml)).text();
    assert.ok(result.includes(ref) && !result.includes('fixture'));
});

const {lifecycle} = require('../app/sdk/status.cjs');
test('status contains only fixed identifiers and owner wait has a separate bounded deadline',()=>{
    const queue = new Map(), events = [];
    const status = lifecycle(event=>events.push(event),(handler,ms)=>{ queue.set(handler,ms);return handler; },
        handler=>queue.delete(handler));
    const fail = code=>status.end(code);
    for (const stage of ['config','login','callback','sdk','connect','join']) status.step(stage,fail);
    assert.deepEqual([...queue.values()],[45000]);
    status.step('wait',fail);
    const [limit] = queue.keys();
    status.step('wait',fail);
    status.step('private-test-marker',fail);
    assert.deepEqual([...queue.values()],[1800000]);
    assert.ok(queue.has(limit));
    limit();
    status.step('joined',fail);
    assert.deepEqual(events.slice(-2),[{stage:'wait',code:'WAIT_TIMEOUT'},{stage:'closed',code:'END'}]);
    assert.equal(events.length,9);
    assert.equal(queue.size,0);
});

test('joining cancels wait expiration and ignores an unrecognized error',()=>{
    const queue = new Set(), events = [];
    const status = lifecycle(event=>events.push(event),handler=>{queue.add(handler);return handler;},
        handler=>queue.delete(handler));
    status.step('wait',()=>{});
    assert.equal(queue.size,1);
    status.step('joined',()=>{});
    assert.equal(queue.size,0);
    status.end('private-test-marker');
    assert.deepEqual(events.map(e=>e.code),['WAIT','OK','END']);
});

test('sharing transport only joins anonymously on its own sid and exact room',async()=>{
    const controller = new AbortController();
    let count = 0;
    const pipe = transport({origin:'https://meet.invalid'},'Study',controller.signal,async url=>{
        count++;
        assert.equal(url.search,'?room=study');
        return '<body sid="share" xmlns="http://jabber.org/protocol/httpbind"/>';
    });
    pipe.restrictGuest({domain:'meet.invalid',anonymousdomain:'guest.meet.invalid',muc:'conference.meet.invalid'});
    const send = (xml,query)=>pipe.post(Buffer.from(xml),query);
    const hello = '<body xmlns="http://jabber.org/protocol/httpbind" to="guest.meet.invalid"/>';
    await assert.rejects(send(hello.replace('guest.','')));
    await assert.rejects(send(hello,'?token=invalid'));
    await send(hello);
    const request = '<body sid="share" xmlns="http://jabber.org/protocol/httpbind"><iq xmlns="jabber:client" type="set" to="focus.meet.invalid"><conference xmlns="http://jitsi.org/protocol/focus" room="study@conference.meet.invalid"/></iq></body>';
    await assert.rejects(send(request.replace('study','different')));
    await assert.rejects(send(request.replace('room=', 'token="invalid" room=')));
    await assert.rejects(send(request.replace('share','original')));
    await send(request);
    await assert.rejects(pipe.post(Buffer.from(request),'',true));
    const leave = '<body xmlns="http://jabber.org/protocol/httpbind" sid="share" type="terminate"/>';
    await pipe.post(Buffer.from(leave),'',true);
    controller.abort();
    await assert.rejects(send(request));
    assert.equal(count,3);
});
