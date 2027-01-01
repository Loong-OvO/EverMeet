const test=require('node:test');
const assert=require('node:assert/strict');
const {measure,useSummary}=require('../frontend/session.ts');

test('SDK transport lifetime, restart, rollback and same-call handover',async t=>{
    let time=1000,next,checkpoint,share,connected=true;
    function peer(n){
        return {n,async getStats(){
            const rows=[{id:'tr',type:'transport',timestamp:time,bytesSent:this.n,bytesReceived:2*this.n,
                selectedCandidatePairId:'pair'},
                {id:'pair',type:'candidate-pair',state:'succeeded',currentRoundTripTime:0.015,bytesSent:1000000},
                {id:'rtp',type:'outbound-rtp',bytesSent:999999}];
            return new Map(rows.map(r=>[r.id,r]));
        }};
    }
    const first=peer(100);
    let pc=first;
    t.mock.method(performance,'now',()=>time);
    global.window={
        controls:{connection:()=>pc,summary:()=>({connected,share})},
        client:{checkpoint:value=>{checkpoint=value;}},
        setTimeout:callback=>{next=callback;return 0;}
    };
    t.after(()=>{delete global.window;});
    const state=()=>useSummary.getState();
    const tick=async()=>{time+=1000;await next();};
    let stop=measure(()=>{});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(state().main.sentBytes,100);
    assert.equal(state().main.rttMs,15);
    assert.equal(state().main.upBps,null);
    pc.n=150;
    share={key:{},sending:true,guest:true,pc:peer(300)};
    await tick();
    assert.equal(state().main.upBps,400);
    assert.equal(state().total.sentBytes,450);
    pc.n=5;
    await tick();
    assert.equal(state().main.upBps,null);
    assert.equal(state().independent,1000);
    assert.equal(state().total.sentBytes,450);
    share=undefined;
    pc=peer(20);
    await tick();
    assert.equal(state().guest,undefined);
    assert.equal(state().total.sentBytes,470);
    pc=first;
    pc.n=15;
    share={key:{},sending:true,guest:true,pc:peer(200)};
    await tick();
    assert.equal(state().total.sentBytes,680);
    assert.equal(state().current,0);
    share={key:{},sending:true,guest:false,pc};
    await tick();await tick();
    assert.equal(state().ordinary,1000);
    assert.equal(state().guest,undefined);
    assert.equal(state().total.sentBytes,680);
    share=undefined;
    connected=false;
    await tick();
    assert.equal(state().main.status,'offline');
    stop();
    assert.deepEqual(checkpoint,[6000,1000,1000,680,1360]);
    connected=true;
    pc=peer(1);
    stop=measure(()=>{},checkpoint);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(state().total.sentBytes,681);
    stop();
    stop=measure(()=>{});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(state().total.sentBytes,1);
    assert.equal(state().joined,0);
    stop();
});
