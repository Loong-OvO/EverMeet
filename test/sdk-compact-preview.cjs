const assert=require('node:assert/strict');
const {BrowserWindow}=require('electron');
const {probe}=require('./sdk-selfview.cjs');
const {loopback}=require('./sdk-recovery.cjs');
const {pixels}=require('./sdk-share-pair.cjs');

// Both main conference tracks are already live. Send a separate synthetic
// screen to an actual receiver and watch its local copy across minimization.
module.exports=async function({win,wc,click,wait,scenario,page,shot}){
    require('./sdk-share.cjs').routeShares(scenario,{relayGuestLeave:true});
    const tap=id=>click(id,wc);
    await page(`const prop=conference.constructor.prototype.setLocalParticipantProperty;
        conference.constructor.prototype.setLocalParticipantProperty=function(...args){
            if(this!==conference)window.aux=this;
            return prop.apply(this,args);
        };void 0`);
    await tap('shareButton');
    await page("$('sound').value='';$('sound').dispatchEvent(new Event('change'))");
    await tap('shareStart');
    await wait(()=>page("media.active && $('progress').textContent.includes('正在采集')"),'independent share');
    await page('('+loopback.toString()+')()');
    await page('('+probe.toString()+')(true)');
    await wait(()=>page("!$('selfView').hidden"),'preview sender');
    const counts=()=>[scenario.grants,scenario.picks,scenario.guestJoins,scenario.joined];
    const initial=counts();
    assert.deepEqual(initial,[1,1,1,1]);
    const viewer=()=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/viewer.html'));
    await tap('selfView');
    await wait(()=>viewer()?.isVisible(),'local preview');
    const local=viewer().webContents;
    assert.ok(local.isAudioMuted() && await local.executeJavaScript("!document.querySelector('audio,video')"));
    const sample=()=>local.executeJavaScript('('+pixels.toString()+')()');
    await wait(async()=> (await sample())?.x>=0,'first screen frame');
    const first=await page('readVideo()');
    await shot('before-mini-preview',local);
    win.focus();
    await tap('shareClose');
    return {
        async closeWhileCompact(){
            const seen=new Set();
            await wait(async()=>{
                const marker=await sample();
                assert.deepEqual(marker?.tags,[1]);
                if(marker.x>=0)seen.add(marker.x);
                return seen.size>=3;
            },'self preview moving in compact mode');
            await shot('during-mini-preview',local);
            const before=await page('readVideo()');
            assert.ok(before.frames>first.frames && before.bytes>first.bytes);
            await click('close',local);
            await wait(()=>!viewer() && page('!selfTest.active()'),'preview released');
            let after;
            await wait(async()=>{
                after=await page('readVideo()');
                return after.frames>before.frames && after.bytes>before.bytes;
            },'still sending in compact mode');
            const sender=await page('selfTest.sample()');
            assert.ok(after.same && !after.inbound && sender.same && !sender.peers);
            assert.deepEqual(counts(),initial);
            console.log('COMPACT_SHARE_OK',JSON.stringify({bytes:before.bytes-first.bytes,frames:before.frames-first.frames,
                afterClose:after.bytes-before.bytes,extraPeers:sender.peers,grants:initial[0],picks:initial[1]}));
        },
        async stop(){
            await tap('liveStop');
            await wait(()=>!scenario.captures.size && page('!media.active && selfTest.ended() && !aux.getLocalTracks().length'),'native share stop');
            await wait(()=>page('!conference.getParticipants().length && !conference.p2pJingleSession'),'sharing guest left');
            await page('selfTest.cleanup();closeVideo()');
        }
    };
};
