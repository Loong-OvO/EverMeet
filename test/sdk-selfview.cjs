const assert = require('node:assert/strict');
const {BrowserWindow,app} = require('electron');

// Offline only. The synthetic BOSH service has no bridge. Establish a local
// sender BEFORE opening the preview. Guest shares already have sdk-streams.
async function probe(guest) {
    const room = guest ? aux : conference;
    const original = room.getActivePeerConnection;
    const raw = room.getLocalTracks().find(t=>t.getVideoType()==='desktop').getTrack();
    let tx,rx;
    if (guest) tx = original.call(room).peerconnection;
    else {
        tx = new RTCPeerConnection({iceServers:[]});
        rx = new RTCPeerConnection({iceServers:[]});
        tx.addTrack(raw,new MediaStream([raw]));
        tx.onicecandidate = ({candidate})=>{ if (candidate) rx.addIceCandidate(candidate); };
        rx.onicecandidate = ({candidate})=>{ if (candidate) tx.addIceCandidate(candidate); };
        await tx.setLocalDescription(await tx.createOffer());
        await rx.setRemoteDescription(tx.localDescription);
        await rx.setLocalDescription(await rx.createAnswer());
        await tx.setRemoteDescription(rx.localDescription);
        // Keep the ordinary connection's final raw transport sample: the
        // same call later uses a different main PC plus a sharing PC.
        const get=tx.getStats.bind(tx);
        tx.getStats=async(...args)=>{
            const report=await get(...args);
            const row=[...report.values()].find(r=>r.type==='transport'&&r.dtlsState==='connected');
            if(row)window.ordinarySample=[row.timestamp,row.bytesSent,row.bytesReceived];
            return report;
        };
        room.getActivePeerConnection = ()=>({peerconnection:tx});
    }
    const tracks = tx.getSenders().map(s=>s.track);
    const clones = [], clone = raw.clone, PC = window.RTCPeerConnection;
    const rooms = guest ? [conference,aux] : [conference];
    const controls = rooms.flatMap(r=>['setReceiverConstraints','setAudioSubscriptionMode','setLastN']
        .map(key=>({room:r,key,method:r[key]})));
    let peers = 0, subscriptions = 0;
    raw.clone = function(){
        const copy = clone.call(this);
        clones.push(copy);
        return copy;
    };
    window.RTCPeerConnection = new Proxy(PC,{construct(target,args){
        peers++;
        return new target(...args);
    }});
    controls.forEach(({room,key,method})=>room[key]=function(...args){
        subscriptions++;
        return method.apply(this,args);
    });
    window.selfTest = {
        // Simulate the bridge withdrawing and restoring a video sender.
        publish:enabled=>tx.getSenders()[0].replaceTrack(enabled?raw:null),
        ended:()=>raw.readyState==='ended',
        active:()=>clones.filter(c=>c.readyState==='live').length,
        async sample(){
            const sums = {video:0,audio:0};
            for (const row of (await tx.getStats()).values()) {
                if (row.type==='outbound-rtp') sums[row.kind]+=row.bytesSent;
            }
            const same = tracks.length===tx.getSenders().length && tracks.every(t=>
                t.readyState==='live' && tx.getSenders().some(s=>s.track===t));
            return {...sums,same,peers,subscriptions};
        },
        cleanup(){
            if (!guest) {
                room.getActivePeerConnection = original;
                tx.close();
                rx.close();
            }
            delete raw.clone;
            window.RTCPeerConnection = PC;
            controls.forEach(({room,key,method})=>room[key]=method);
            delete window.selfTest;
        }
    };
}

module.exports = async function check({page,tap,wait,shot,click,scenario,wc},remote) {
    const name = remote?'guest':'main';
    const viewers = ()=>BrowserWindow.getAllWindows().filter(w=>w!==remote && w.webContents.getURL().endsWith('/viewer.html'));
    const counts = ()=>[scenario.grants,scenario.picks,scenario.joined,scenario.guestJoins,scenario.attempts.length];
    const sample = ()=>page('selfTest.sample()');
    await page('('+probe.toString()+')('+!!remote+')');
    await wait(()=>page("!$('selfView').hidden"),'preview available');
    await shot('self-'+name+'-share',wc);
    const initial = counts(), before = await sample();
    assert.ok(before.video>0 && initial[0]>0);
    assert.equal(await page("client.share('selfView',{id:'wrong',en:false})"),false);
    assert.equal(viewers().length,0);
    await tap('selfView');
    await wait(()=>viewers()[0]?.isVisible(),'preview open');
    const [win] = viewers(), view = win.webContents;
    const read = code=>view.executeJavaScript(code);
    // Locate the moving marker from canvas-display in actual displayed pixels.
    const marker = ()=>read(`(()=>{
        const c=document.querySelector('canvas');
        if (!c || c.hidden) return -1;
        const row=c.getContext('2d').getImageData(0,Math.floor(c.height*.915),c.width,1).data;
        return row.findIndex((v,i)=>i%4===0 && v>65)/4;
    })()`);
    await wait(async()=>await marker()>=0,'first local frame');
    assert.equal(await read("getComputedStyle(document.querySelector('header strong')).userSelect"),'none');
    const x = await marker();
    let next;
    await wait(async()=>(next=await marker())>=0 && next!==x,'changing local pixels');
    assert.ok(view.isAudioMuted());
    assert.ok(await read("!window.client && !document.querySelector('audio,video') && document.title.includes('本机预览')"));
    assert.ok(await read("performance.getEntriesByType('resource').every(r=>r.name.startsWith('file:'))"));
    await shot('self-'+name,view);
    await tap('selfView');
    assert.equal(viewers().length,1);
    assert.equal(viewers()[0],win);
    if (!app.commandLine.hasSwitch('headless')) await wait(()=>win.isFocused(),'preview focus');
    await click('plus',view);
    assert.ok(await read("document.getElementById('fit').textContent.includes('%')"));
    const offset = ()=>read("document.querySelector('main').scrollLeft");
    const start = await offset();
    view.sendInputEvent({type:'mouseDown',x:220,y:160,button:'left',clickCount:1});
    await wait(()=>read("document.querySelector('canvas').classList.contains('grabbing')"),'preview pan');
    view.sendInputEvent({type:'mouseMove',x:170,y:160,modifiers:['leftButtonDown']});
    view.sendInputEvent({type:'mouseUp',x:170,y:160,button:'left',clickCount:1});
    await wait(async()=>await offset()>start,'preview scroll');
    await click('fit',view);
    assert.equal(await offset(),0);
    assert.equal(await page('selfTest.active()'),1);
    const headless = app.commandLine.hasSwitch('headless');
    if (headless) win.hide();
    else {
        win.minimize();
        await wait(()=>win.isMinimized(),'preview minimized');
    }
    await wait(async()=>await page('selfTest.active()')===0,'preview paused');
    await tap('selfView');
    await wait(async()=>win.isVisible() && !win.isMinimized() && await page('selfTest.active()')===1 && await marker()>=0,'preview resumed');
    const during = await sample();
    await click('close',view);
    await wait(async()=>win.isDestroyed() && await page('selfTest.active()')===0,'preview released');
    let after;
    await wait(async()=>(after=await sample()).video>during.video && (!remote || after.audio>during.audio),'still sending');
    assert.deepEqual(counts(),initial);
    assert.ok(during.video>before.video && (!remote || during.audio>before.audio));
    console.log('SELF_'+name,JSON.stringify({x,next,before,during,after,headless,
        grants:initial[0],picks:initial[1],delta:counts().map((n,i)=>n-initial[i])}));
    assert.ok(after.same && !after.peers && !after.subscriptions);
    if (remote) {
        assert.ok(!remote.isDestroyed() && remote.isVisible());
        await page('selfTest.cleanup();void 0');
        return;
    }
    await tap('selfView');
    await wait(()=>viewers()[0]?.isVisible() && page('selfTest.active()===1'),'preview reopen');
    const old = viewers()[0];
    await page('selfTest.publish(false)');
    await wait(async()=>old.isDestroyed() && await page("$('selfView').hidden && selfTest.active()===0"),'sender withdrawn');
    await page('selfTest.publish(true)');
    await wait(()=>page("!$('selfView').hidden"),'sender restored');
    assert.equal(viewers().length,0);
    await tap('selfView');
    await wait(()=>viewers()[0]?.isVisible() && page('selfTest.active()===1'),'fresh preview');
    return viewers()[0];
};

module.exports.probe = probe;
