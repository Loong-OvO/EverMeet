const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {request,transport,TransportFailure}=require('../app/sdk/transport.cjs');
const {guestPosts}=require('../app/sdk/guest-post.cjs');
const {detail}=require('../app/diagnostics/messages.cjs');

const ns='xmlns="http://jabber.org/protocol/httpbind"';
const hello='<body '+ns+' rid="10" to="guest.invalid"/>';
const reply='<body '+ns+' sid="synthetic"/>';
const poll=id=>'<body '+ns+' rid="'+id+'" sid="synthetic"/>';
function setup(){
    const state={active:true,events:[],calls:0};
    const controller=new AbortController();
    const pipe=transport({origin:'https://meet.invalid'},'Study',controller.signal,async()=>{
        state.calls++;
        return state.send ? state.send() : reply;
    });
    pipe.restrictGuest({domain:'meet.invalid',anonymousdomain:'guest.invalid',muc:'conference.invalid'});
    const post=guestPosts({pipe,active:()=>state.active,published:()=>false,
        trace:(code,message)=>state.events.push({code,message}),
        halt:cause=>{state.active=false;state.cause=cause;}});
    state.run=xml=>post({arrayBuffer:async()=>Buffer.from(xml)});
    state.leave=()=>{state.active=false;controller.abort();};
    return state;
}

test('coalesce overlapping XHRs, replay a completed response locally and tolerate out-of-order completion',async()=>{
    const s=setup();
    const deferred=Promise.withResolvers();
    s.send=()=>deferred.promise;
    const first=s.run(hello), duplicate=s.run(hello);
    deferred.resolve(reply);
    for(const response of await Promise.all([first,duplicate]))assert.equal(await response.text(),reply);
    assert.equal(s.calls,1);
    const slow=Promise.withResolvers();
    s.send=()=>{s.send=null;return slow.promise;};
    const late=s.run(poll(12));
    assert.equal((await s.run(poll(11))).status,200);
    assert.equal((await s.run(poll(11))).status,200);
    slow.resolve(reply);
    assert.equal((await late).status,200);
    assert.equal(s.calls,3);
    assert.equal((await s.run(hello)).status,410);
    assert.equal(s.cause,'request');
    assert.equal(s.calls,3);
});

test('a retry cannot replace the opening, change its bytes or cross the guest grant',async()=>{
    for(const bad of [hello.replace('10','11'),hello.replace('/>',' />')]){
        const s=setup();
        s.send=()=>{throw new TransportFailure('connect',0,true);};
        assert.equal((await s.run(hello)).status,503);
        assert.equal((await s.run(bad)).status,410);
        assert.equal(s.calls,1);
    }
    for(const bad of [poll(11).replace('synthetic','other'),poll(11).replace('11','-1'),
        poll(11).replace('/>','><presence to="elsewhere"/></body>')]){
        const s=setup();
        await s.run(hello);
        assert.equal((await s.run(bad)).status,410);
        assert.equal(s.calls,1);
        assert.ok(['scope','request'].includes(s.cause));
    }
});

test('unknown opening delivery never replays, even on gateway errors and timeouts',async()=>{
    for(const failure of [new TransportFailure('http',503),new TransportFailure('timeout'),
        new TransportFailure('reset'),new TransportFailure('truncated',200)]){
        const s=setup();
        s.send=()=>{throw failure;};
        assert.equal((await s.run(hello)).status,410);
        assert.equal((await s.run(hello)).status,410);
        assert.equal(s.calls,1);
    }
});

test('established requests use separate bounded retries and only accept their original body',async()=>{
    const s=setup();
    await s.run(hello);
    s.send=()=>{throw new TransportFailure('timeout');};
    for (const id of [11,12])assert.equal((await s.run(poll(id))).status,503);
    s.send=null;
    assert.equal((await s.run(poll(12))).status,200);
    assert.equal((await s.run(poll(11).replace('/>',' />'))).status,410);
    assert.equal(s.calls,4);
    assert.deepEqual(s.events.map(e=>e.code),['GUEST_RETRY','GUEST_RETRY','GUEST_RECOVERED','GUEST_POST']);
    assert.equal(s.cause,'request');
});

test('a successful adjacent poll cannot replenish a failing RID budget',async()=>{
    const s=setup();
    await s.run(hello);
    const reset=()=>{throw new TransportFailure('reset');};
    s.send=reset;
    assert.equal((await s.run(poll(11))).status,503);
    s.send=null;
    assert.equal((await s.run(poll(12))).status,200);
    s.send=reset;
    assert.equal((await s.run(poll(11))).status,410);
    assert.match(s.events.at(-1).message,/retry=1 exhausted$/);
    assert.equal(s.calls,4);
});

test('never retry policy, protocol, scope or unknown errors, never serialize arbitrary details',async()=>{
    for(const [cause,send] of [
        ['denied',()=>{throw new TransportFailure('http',401);}],
        ['http',()=>{throw new TransportFailure('http',400);}],
        ['size',()=>{throw new TransportFailure('size',200);}],
        ['transport',()=>{throw new TransportFailure('transport');}],
        ['local',()=>{throw Error('private-test-marker');}],
        ['terminated',()=>'<body '+ns+' type="terminate"/>'],
        ['response',()=>reply.replace('synthetic','replacement')]
    ]){
        const s=setup();
        await s.run(hello);
        s.send=send;
        assert.equal((await s.run(poll(11))).status,410);
        assert.equal(s.cause,cause);
        assert.equal(s.events.length,1);
        const {message}=s.events[0];
        assert.equal(detail('guest',message),message);
        assert.ok(!/private-test-marker|synthetic|rid=/.test(message));
        assert.equal(detail('guest',message+' private-test-marker'),null);
        assert.equal(detail('share','guest '+cause),'guest '+cause);
    }
});

test('late success or failure after exit cannot recover, halt or extend the session',async()=>{
    for(const result of [reply,null]){
        const s=setup();
        await s.run(hello);
        const late=Promise.withResolvers();
        s.send=()=>late.promise;
        const post=s.run(poll(11));
        await Promise.resolve();
        assert.equal(s.calls,2);
        s.leave();
        if(result)late.resolve(result);
        else late.reject(new TransportFailure('reset'));
        assert.equal((await post).status,410);
        assert.deepEqual(s.events,[]);
    }
});

test('HTTPS adapter distinguishes unsent connect errors, unknown resets, TLS failures and socket timeout',async t=>{
    let emit;
    t.mock.method(require('node:https'),'request',()=>{
        const req=new EventEmitter();
        req.setTimeout=(ms,fn)=>{assert.equal(ms,90000);req.timeout=fn;};
        req.destroy=()=>{};
        req.end=()=>emit(req);
        return req;
    });
    for(const [code,syscall,kind,unsent] of [
        ['EAI_AGAIN','getaddrinfo','connect',true],['ECONNREFUSED','connect','connect',true],
        ['ECONNRESET','read','reset',false],['CERT_HAS_EXPIRED',null,'transport',false],
        [null,null,'timeout',false]
    ]){
        emit=req=>code?req.emit('error',{code,syscall}):req.timeout();
        await assert.rejects(request(null,new AbortController().signal,Buffer.from(hello)),
            e=>e instanceof TransportFailure && e.kind===kind && e.unsent===unsent);
    }
});
