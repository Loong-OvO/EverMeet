const assert = require('node:assert/strict');
const {test} = require('node:test');
const vm = require('node:vm');
const selfView = require('../app/sdk/self-view.cjs');

function setup() {
    let receive, notify, calls = 0, reads = 0, stops = 0;
    const button = {hidden:true};
    class MediaStreamTrackProcessor {
        constructor({maxBufferSize}) {
            assert.equal(maxBufferSize,1);
            const pending = Promise.withResolvers();
            this.readable = {getReader:()=>({
                read(){ reads++; return pending.promise; },
                async cancel(){ pending.resolve({done:true}); }
            })};
        }
    }
    const window = {MediaStreamTrackProcessor,addEventListener(_,f){receive=f;},removeEventListener(){receive=null;}};
    const origin = 'https://sdk.invalid';
    const create = vm.runInNewContext('('+selfView.toString()+')',{window,location:{origin},
        document:{documentElement:{lang:'en'}},MediaStreamTrackProcessor});
    const client = {
        view(f){ notify=f; },
        async share(cmd,data){ assert.equal(cmd,'selfView'); assert.equal(data.en,true); calls++; return true; }
    };
    const video = Object.assign(new EventTarget(),{readyState:'live',enabled:true,clone:()=>({stop(){stops++;}})});
    const sender = {track:video,getParameters:()=>({encodings:[{active:true}]})};
    const pc = Object.assign(new EventTarget(),{connectionState:'connected',
        getTransceivers:()=>[{sender,currentDirection:'sendonly'}]});
    const share = {id:'share',published:true,video,room:{getActivePeerConnection:()=>({peerconnection:pc})}};
    const api = create(button,client,()=>share);
    const connect = (nonce,from=origin)=>{
        const port = {addEventListener(){},postMessage(){},close(){this.closed=true;}};
        receive({source:window,origin:from,data:{type:'plus-self',id:nonce},ports:[port]});
        return port;
    };
    const attach = async()=>{
        await button.onclick({isTrusted:true});
        notify('self-detach',{id:share.id,nonce:1});
        const port = connect(1);
        notify('self-visible',{nonce:1,visible:true});
        port.onmessage({data:'next'});
        return port;
    };
    return {api,button,pc,sender,share,notify,connect,attach,counts:()=>[calls,reads,stops]};
}

test('local preview requires publication, sender, trusted click, matching origin and port',async()=>{
    const {api,button,pc,sender,share,notify,connect,counts} = setup();
    api.update(share,pc,false);
    assert.ok(button.hidden);
    sender.track = null;
    api.update(share,pc,true);
    assert.ok(button.hidden);
    sender.track = share.video;
    api.update(share,pc,true);
    assert.equal(button.hidden,false);
    await button.onclick({isTrusted:false});
    notify('self-detach',{id:share.id,nonce:1});
    assert.ok(connect(1).closed);
    assert.deepEqual(counts(),[0,0,0]);
    await button.onclick({isTrusted:true});
    notify('self-detach',{id:share.id,nonce:2});
    assert.equal(connect(2,'https://other.invalid').onmessage,undefined);
    assert.ok(connect(1).closed);
    const port = connect(2);
    assert.ok(connect(2).closed);
    port.onmessage({data:'next'});
    assert.deepEqual(counts(),[1,0,0]);
    notify('self-visible',{nonce:2,visible:true});
    assert.deepEqual(counts(),[1,1,0]);
    port.onmessage({data:'next'});
    assert.ok(port.closed);
    assert.deepEqual(counts(),[1,1,1]);
});

for (const reason of ['mute','ended','disconnect','switch','dispose']) {
    test('local preview drops outstanding read on '+reason,async()=>{
        const {api,button,share,pc,attach,counts,sender,notify,connect} = setup();
        api.update(share,pc,true);
        const port = await attach();
        assert.deepEqual(counts(),[1,1,0]);
        if (reason==='dispose') api.dispose();
        else if (reason==='switch') {
            share.video = sender.track = Object.assign(new EventTarget(),{enabled:true,readyState:'live'});
            api.update(share,pc,true);
            notify('self-detach',{id:share.id,nonce:1});
            assert.ok(connect(1).closed);
        } else if (reason==='disconnect') {
            pc.connectionState = 'disconnected';
            pc.dispatchEvent(new Event('connectionstatechange'));
        } else share.video.dispatchEvent(new Event(reason));
        assert.equal(button.hidden,reason!=='switch');
        assert.ok(port.closed);
        port.onmessage({data:'next'});
        await Promise.resolve();
        assert.deepEqual(counts(),[1,1,1]);
    });
}
