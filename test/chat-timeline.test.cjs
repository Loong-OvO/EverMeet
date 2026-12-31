const test = require('node:test');
const assert = require('node:assert/strict');
const {openTimeline,chatReducer,conversation} = require('../frontend/chat-timeline.ts');

const message = {type:'message',kind:'public',at:20,sender:'a',name:'Example',id:'one',text:'hello'};
function room() {
    let state=openTimeline('self');
    return {
        get state(){ return state; },
        send(event){ state=chatReducer(state,{session:state.session,...event}); },
        rows(peer=null){ return conversation(state,peer); },
        unread(peer=null){ return this.rows(peer).filter(item=>item.unread).length; }
    };
}

test('a real ID deduplicates only within sender, channel, peer and event type',()=>{
    const r=room();
    r.send(message);
    r.send({...message,name:'Renamed',at:21});
    r.send({...message,id:'two'});
    r.send({...message,sender:'b'});
    r.send({...message,kind:'private',peer:'a'});
    r.send({...message,type:'join'});
    r.send({...message,type:'leave'});
    r.send({...message,type:'leave'});
    assert.deepEqual(r.rows().map(row=>row.kind),['public','public','public','join','leave']);
    assert.equal(r.rows('a').length,1);
    assert.equal(r.rows('b').length,0);
    assert.equal(r.unread(),3);
    assert.equal(r.unread('a'),1);
    r.send({type:'read',peer:'a'});
    r.send({...message,kind:'private',peer:'a'});
    assert.equal(r.unread('a'),0);
    assert.equal(r.unread(),3);
    r.send({type:'read',peer:null});
    assert.equal(r.unread(),0);
});

test('missing IDs remain separate, history is quiet, timestamp ties are stable and text stays literal',()=>{
    const r=room();
    const text='  <b>sample</b>\n**plain**  ';
    for (const id of [undefined,undefined,'']) r.send({...message,id,text});
    r.send({...message,history:true,at:2});
    assert.deepEqual(r.rows().map(row=>row.key),[4,1,2,3]);
    assert.equal(r.unread(),3);
    for (const row of r.rows().slice(1)) assert.equal(row.text,text);
});

test('attempts and failures reconcile only with the matching self echo, never delivery',()=>{
    const r=room();
    const draft={type:'attempt',kind:'private',peer:'a',id:'one',text:'draft',at:30};
    const echo={...message,kind:'private',peer:'a',sender:'self',at:10,text:'draft'};
    const fail={type:'fail',peer:'a',id:'one'};
    r.send(draft);
    r.send({...draft,peer:'b'});
    r.send({...message,kind:'private',peer:'a'});
    r.send(fail);
    assert.equal(r.rows('a')[1].status,'failed');
    r.send(echo);
    r.send(echo);
    r.send(fail);
    r.send(draft);
    assert.deepEqual(r.rows('a').map(row=>row.status),['echoed',undefined]);
    assert.equal(r.rows('b')[0].status,'unconfirmed');
    assert.equal(r.unread('a'),1);
    assert.equal(r.unread('b'),0);
    assert.equal(r.rows().length,0);
    r.send({...echo,kind:'public',peer:undefined});
    r.send({...draft,kind:'public',peer:undefined});
    assert.equal(r.rows().length,1);
    assert.equal(r.rows()[0].status,'echoed');
});

test('a stale callback cannot refill cleared, exited or rejoined meetings',()=>{
    const r=room();
    const stale={...message,session:r.state.session};
    r.send(message);
    r.send({type:'clear'});
    r.send(stale);
    assert.equal(r.state.entries.length,0);
    r.send(message);
    assert.equal(r.unread(),1);
    const current=r.state.session;
    r.send({type:'exit'});
    r.send({...message,session:current});
    r.send(message);
    assert.equal(r.state.session,null);
    assert.equal(r.state.entries.length,0);
    const rejoined=room();
    rejoined.send(stale);
    assert.equal(rejoined.unread(),0);
});

test('bad IDs never turn a private message into a public one or a different thread',()=>{
    const r=room();
    for (const id of ['',null,undefined,0,{},' a','a\n','x'.repeat(257)]) {
        assert.throws(()=>openTimeline(id));
        r.send({...message,sender:id});
        r.send({...message,kind:'private',peer:id});
        r.send({...message,type:'attempt',id});
    }
    r.send({...message,kind:'private',peer:'b'});
    r.send({...message,kind:'public',peer:'a'});
    r.send({...message,at:NaN});
    r.send({...message,text:'x'.repeat(8193)});
    assert.equal(r.state.entries.length,0);
    r.send({...message,sender:'__proto__',kind:'private',peer:'__proto__'});
    assert.equal(r.rows('__proto__').length,1);
    assert.equal(r.rows().length,0);
});

test('retention bounds unread and duplicate tracking without mutating prior snapshots',()=>{
    const r=room();
    const before=r.state;
    for (let i=0;i<510;i++) r.send({...message,at:i,id:String(i)});
    r.send({...message,at:1,id:'late'});
    assert.equal(before.entries.length,0);
    assert.equal(r.unread(),500);
    assert.equal(r.rows()[0].at,10);
    r.send({...message,id:'509',at:600});
    assert.equal(r.rows().at(-1).at,509);
});
