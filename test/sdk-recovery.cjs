const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const {TransportFailure}=require('../app/sdk/transport.cjs');

// A real Chromium receiver consumes the exact track published to the SDK.
// The offline BOSH counterpart does not provide a JVB.
async function loopback() {
    const tx=new RTCPeerConnection({iceServers:[]}), rx=new RTCPeerConnection({iceServers:[]});
    const original=aux.getLocalTracks()[0];
    const raw=original.getTrack();
    tx.addTrack(raw,new MediaStream([raw]));
    tx.onicecandidate=({candidate})=>{if(candidate)rx.addIceCandidate(candidate);};
    rx.onicecandidate=({candidate})=>{if(candidate)tx.addIceCandidate(candidate);};
    await tx.setLocalDescription(await tx.createOffer());
    await rx.setRemoteDescription(tx.localDescription);
    await rx.setLocalDescription(await rx.createAnswer());
    await tx.setRemoteDescription(rx.localDescription);
    aux.getActivePeerConnection=()=>({peerconnection:tx});
    window.readVideo=async()=>{
        const row=[...(await rx.getStats()).values()].find(r=>r.type==='inbound-rtp' && r.kind==='video');
        return {frames:row?.framesDecoded||0,bytes:row?.bytesReceived||0,
            same:original===aux.getLocalTracks()[0] && raw.readyState==='live' && tx.getSenders()[0].track===raw,
            inbound:[...(await tx.getStats()).values()].some(r=>r.type==='inbound-rtp' && r.bytesReceived>0)};
    };
    window.closeVideo=()=>{tx.close();rx.close();};
}

module.exports=async({view,js,page,wait,click,key,shot,scenario})=>{
    await click('joinGuest');
    await click('joinNow');
    if(await js("$('trust').open"))await click('trustNow');
    await wait(async()=>view()&&!view().isLoading()&&await page("typeof joined!=='undefined' && joined"),'admission');
    const wc=view(), tap=id=>click(id,wc);
    const alive=async()=>assert.ok(view()===wc && await page('joined && !closed && !detached && !interrupted'));
    const events=(code)=>scenario.states.filter(e=>e.code===code);
    await page(`
        const setProp=conference.constructor.prototype.setLocalParticipantProperty;
        conference.constructor.prototype.setLocalParticipantProperty=function(...args){
            if(this!==conference)window.aux=this;
            return setProp.apply(this,args);
        };void 0`);
    let mode='opening', failed, duplicates=0, release, calls=0, holdSignal;
    scenario.guestRequest=async(body,signal,reply)=>{
        const xml=body.toString();
        if (/unavailable|type="terminate"/.test(xml)) return reply();
        if (failed) {
            const rid=data=>data.toString().match(/\brid="(\d+)"/)?.[1];
            if (rid(body)!==rid(failed)) return reply();
            if (!body.equals(failed)) throw Error('changed request');
            failed=undefined;
            duplicates++;
            if (mode==='holdRetry') {
                mode='idle';
                holdSignal=signal;
                const response=await reply();
                await new Promise(resolve=>{release=resolve;});
                return response;
            }
            if (mode==='persistent') {
                calls++;
                throw new TransportFailure('http',503);
            }
            mode=mode==='opening'?'joining':'idle';
            return reply();
        }
        if (mode==='idle') return reply();
        calls++;
        if (mode==='hold') {
            mode='idle';
            holdSignal=signal;
            await new Promise(resolve=>{release=resolve;});
            throw new TransportFailure('http',403);
        }
        if (mode==='auth') {
            if (!xml.includes('<auth ')) return reply();
            return require('./sdk-bosh.cjs')(body,signal,{guest:true,authRejected:true});
        }
        if (mode==='denied') throw new TransportFailure('http',403);
        if (mode==='invalid') return '<private-test-marker/>';
        if (mode==='unknown') throw new TransportFailure('reset');
        failed=body;
        if (mode==='opening') throw new TransportFailure('connect',0,true);
        if (mode==='joining') throw new TransportFailure('http',502);
        throw new TransportFailure(mode==='persistent'?'http':'reset',mode==='persistent'?503:0);
    };
    async function open(){
        await tap('shareButton');
        await page("$('sound').value='';$('sound').dispatchEvent(new Event('change'))");
    }
    const started=()=>wait(()=>page("media.active && $('progress').textContent.includes(document.documentElement.lang==='en'?'Capturing. Local send status':'正在采集')"),'publishing');
    await open();
    await tap('shareStart');
    await started();
    assert.equal(duplicates,2);
    const pair=async generation=>{
        await page('('+loopback.toString()+')()');
        await wait(()=>page('readVideo().then(r=>r.frames>1)'),'loopback frames');
        return require('./sdk-share-pair.cjs')({page,tap,click,shot,scenario,wait},generation);
    };
    const first=await pair(1);
    await first.open('before');
    mode='published';
    await wait(()=>events('GUEST_RECOVERED').length===3,'same request after publish');
    const a=await page('readVideo()');
    await delay(1350);
    const b=await page('readVideo()');
    assert.ok(b.same && !b.inbound && b.frames>a.frames && b.bytes>a.bytes);
    assert.equal(duplicates,3);
    for(const code of ['ADD_VIDEO','SHARE_ON','TRACK_LIVE'])assert.equal(events(code).length,1,code);
    for(const stage of ['guest','binding'])assert.equal(events('OK').filter(e=>e.stage===stage).length,1);
    assert.ok(await page("media.active && !aux.isP2PEnabled() && aux.getLocalTracks().length===1"));
    await wait(()=>events('SENDING').length>0,'local progress');
    await shot('recovered',wc);
    console.log('RECOVERY_RTP',b.bytes-a.bytes,b.frames-a.frames,'sameTrack',b.same,'inbound',b.inbound);
    await first.motion('recovered');
    await first.unchanged();
    await first.close();
    await first.open('reopened');
    const stopped=async(reason,text)=>{
        await wait(()=>events('STOP_REASON').at(-1)?.message===reason,reason);
        await wait(()=>page("!media.active && $('shareError').textContent.includes("+JSON.stringify(text)+")"),'error UI');
        await alive();
    };
    calls=0;
    mode='persistent';
    await stopped('guest http','响应异常');
    assert.equal(calls,2);
    await wait(()=>page('!aux.getLocalTracks().length'),'track released');
    await first.released();
    await shot('exhausted',wc);

    const restart=async generation=>{
        mode='idle';
        await tap('shareStart');
        await started();
        return pair(generation);
    };
    const second=await restart(2);
    await second.open('new-share');
    calls=0;
    mode='denied';
    await stopped('guest denied','拒绝');
    assert.equal(calls,1);
    await second.released();
    await shot('denied-live',wc);

    // Hold the SDK's actual duplicate request, then let a successful reply
    // arrive after the user has stopped the share but before retirement.
    const third=await restart(3);
    await third.open('before-stop');
    const retries=events('GUEST_RETRY').length;
    mode='holdRetry';
    await wait(()=>release,'retry awaiting response');
    assert.equal(events('GUEST_RETRY').length,retries+1);
    assert.equal(duplicates,5);
    const snapshot=()=>['GUEST_RECOVERED','GUEST_POST','SHARE_ON','ADD_VIDEO','TRACK_LIVE'].map(code=>events(code).length);
    const beforeStop=snapshot();
    await tap('stopShare');
    assert.ok(!holdSignal.aborted);
    release();
    release=undefined;
    await third.released();
    await wait(()=>holdSignal.aborted,'retirement after manual stop');
    assert.deepEqual(snapshot(),beforeStop);
    assert.equal(events('STOP_REASON').at(-1)?.message,'stop requested');
    await alive();
    assert.ok(await page('!media.active && !aux.getLocalTracks().length'));
    console.log('PAIR_STOP_DURING_RETRY_OK');
    await open();
    for (const [failure,cause,text] of [['denied','denied','拒绝'],['invalid','response','响应无效'],['unknown','reset','传输失败']]) {
        mode=failure;
        calls=0;
        await tap('shareStart');
        await stopped('guest '+cause,text);
        assert.equal(calls,1);
        await shot(failure,wc);
    }
    mode='auth';
    calls=0;
    await tap('shareStart');
    await stopped('guest auth','认证失败');
    assert.equal(calls,2);
    await shot('auth',wc);
    await tap('shareClose');
    await tap('settings');
    await tap('category');
    await wc.insertText('language');
    await key(wc,'Down');
    await key(wc,'Enter');
    await wait(()=>page("!!$('language')"),'language control');
    await page("$('language').focus()");
    await key(wc,'End');
    await key(wc,'Enter');
    await wait(()=>page("document.documentElement.lang==='en'"),'English');
    await tap('dismiss');
    await open();
    mode='denied';
    await tap('shareStart');
    await stopped('guest denied','access was denied');
    await shot('denied-en',wc);
    const {saved}=await js("window.meeting.diagnostics('export')");
    assert.ok(/^EverMeet-\d+\.jsonl$/.test(saved));
    const report=require('node:fs').readFileSync(require('node:path').join(process.env.EVERMEET_UI_SHOTS,saved),'utf8');
    assert.ok(!/private-test-marker|小禾|Study|meet[.]invalid|https?:|fixture|jwt|cookie|eyJ|\brid=|\bsid=|<body/i.test(report));
    const rows=report.trim().split('\n').slice(1).map(line=>JSON.parse(line));
    for(const phase of ['opening','joining','published']){
        assert.ok(rows.some(r=>r.code==='GUEST_RECOVERED'&&r.message?.startsWith('POST '+phase+' ok status=200')&&r.message.endsWith('retry=1 recovered')));
    }
    for(const part of ['http status=503','denied status=403','response status=200','reset status=0','auth status=200']){
        assert.ok(rows.some(r=>r.code==='GUEST_POST'&&r.message?.includes(part)),part);
    }
    for (const [attempt,cause,status,result] of [[1,'http',503,'retry=1 exhausted'],[2,'denied',403,'retry=0 stop']]){
        const failure=rows.find(r=>r.attempt===attempt && r.code==='GUEST_POST');
        assert.ok(failure?.message.startsWith('POST published '+cause+' status='+status+' ') && failure.message.endsWith(result));
        assert.ok(rows.some(r=>r.attempt===attempt && r.code==='STOP_REASON' && r.message==='guest '+cause));
    }
    assert.ok(!rows.some(r=>r.message==='capture ended'));
    console.log('RECOVERY_EXPORT_OK');
    mode='hold';
    await tap('shareStart');
    await wait(()=>release,'delayed opening');
    await tap('stopShare');
    await open();
    await tap('shareStart');
    const count=events('GUEST_POST').length;
    release();
    release=undefined;
    await started();
    await delay(1300);
    assert.ok(holdSignal.aborted && await page('media.active'));
    assert.equal(events('GUEST_POST').length,count);
    mode='hold';
    await wait(()=>release,'delayed published');
    await page('conference.eventEmitter.emit(sdk.events.conference.CONNECTION_INTERRUPTED);void 0');
    await wait(()=>page('!media.active && !aux.getLocalTracks().length'),'disconnect cleanup');
    release();
    await wait(()=>holdSignal.aborted,'transport release');
    assert.equal(events('GUEST_POST').length,count);
    assert.ok(!scenario.leaked);
    await page('conference.eventEmitter.emit(sdk.events.conference.CONNECTION_RESTORED);void 0');
    await alive();
    await tap('exit');
    await wait(()=>!view(),'exit');
    console.log('RECOVERY_STALE_OK');
};

module.exports.loopback=loopback;
