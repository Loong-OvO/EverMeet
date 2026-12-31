const test=require('node:test');
const assert=require('node:assert/strict');
const {receiveGuard}=require('../app/capture/receive.cjs');
const row=(bytesReceived,kind='audio')=>({id:'in',type:'inbound-rtp',kind,bytesReceived,totalAudioEnergy:0});

test('JVB startup: old and in-flight payload at +1003ms does not prove continued reception',()=>{
    for(const applied of [393,429]){
        const read=receiveGuard(),pc={};
        const timeline=[[3,0],[applied,0],[1003,480],[1253,480],[2003,480],[3003,810],[3253,810]];
        assert.deepEqual(timeline.map(([,n])=>read(pc,[row(n)]).action),
            ['idle','idle','verify','idle','idle','verify','idle']);
        assert.equal(read(pc,[row(900)]).action,'verify');
        assert.deepEqual(read(pc,[row(924)]),{action:'receiving',baseline:0,audio:24,video:0,other:0});
    }
});
test('growing silent, rotating and video payload stop sharing, control and repair traffic do not',()=>{
    const read=receiveGuard(),pc={};
    assert.equal(read(pc,[row(50,'video')]).action,'verify');
    assert.equal(read(pc,[row(100,'video')]).action,'receiving');
    const switched={};
    assert.equal(read(switched,[row(200)]).action,'verify');
    assert.equal(read(switched,[{...row(40),id:'new'}]).action,'receiving');
    const control=[{type:'transport',bytesReceived:200},{type:'remote-inbound-rtp',bytesReceived:120}];
    const rtx={type:'codec',id:'repair',mimeType:'video/rtx'};
    for(const n of [42,78])assert.equal(read(pc,[...control,rtx,{...row(n,'video'),codecId:'repair'}]).action,'idle');
    assert.equal(read(pc,[{type:'inbound-rtp',bytesReceived:42}]).action,'invalid');
});

test('a quiet confirmation cannot hide payload arriving every regular interval',()=>{
    const read=receiveGuard(),pc={};
    assert.equal(read(pc,[row(400)]).action,'verify');
    assert.equal(read(pc,[row(400)],true).action,'idle');
    assert.equal(read(pc,[row(410)]).action,'receiving');
    const next={};
    assert.equal(read(next,[row(200)]).action,'verify');
    assert.equal(read(next,[row(200)],true).action,'idle');
    assert.equal(read(next,[row(200)]).action,'idle');
    assert.equal(read(next,[row(210)]).action,'verify');
});
