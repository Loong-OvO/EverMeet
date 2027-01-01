const assert=require('node:assert/strict');
const {BrowserWindow}=require('electron');
const {probe}=require('./sdk-selfview.cjs');

// Read the visible pixels, not a frame callback or the sender's stats.
// The slot identifies the capture and the moving bar detects a frozen copy.
function pixels(){
    const canvas=document.querySelector('canvas');
    if (!canvas || canvas.hidden) return null;
    const {width,height}=canvas, ctx=canvas.getContext('2d');
    const row=y=>ctx.getImageData(0,Math.floor(y*height/540),width,1).data;
    const top=row(80);
    const tags=[1,2,3].filter(i=>top[Math.floor((716+i*48)*width/960)*4]>160);
    const left=row(495).findIndex((v,i)=>i%4===0 && v>65);
    return {tags,x:left/4};
}

module.exports=async({page,tap,click,shot,scenario,wait},generation)=>{
    const viewers=()=>BrowserWindow.getAllWindows().filter(w=>w.webContents.getURL().endsWith('/viewer.html'));
    const counts=()=>[scenario.grants,scenario.picks,scenario.guestJoins,scenario.joined,scenario.attempts.length];
    const before=counts();
    assert.equal(before[0],generation);
    assert.equal(before[1],generation);
    assert.equal(scenario.captures.size,1);
    const [capture]=scenario.captures;
    await page('('+probe.toString()+')(true)');
    await wait(()=>page("!$('selfView').hidden"),'active desktop sender');
    const initial=await page('selfTest.sample()');
    assert.ok(initial.same && initial.video>0);
    let win;
    async function motion(label){
        const seen=new Set();
        await wait(async()=>{
            const frame=await win.webContents.executeJavaScript('('+pixels.toString()+')()');
            if (!frame) return false;
            assert.deepEqual(frame.tags,[generation],'wrong preview capture');
            if (frame.x>=0) seen.add(frame.x);
            return seen.size>=3;
        },'moving preview '+label);
        assert.equal(await page('selfTest.active()'),1);
        await shot('pair-'+label,win.webContents);
        console.log('PAIR_FRAMES',label,generation,...seen);
    }
    async function open(label){
        assert.equal(viewers().length,0);
        await tap('selfView');
        await wait(()=>viewers()[0]?.isVisible(),'manual preview');
        assert.equal(viewers().length,1);
        [win]=viewers();
        assert.ok(win.webContents.isAudioMuted());
        await motion(label);
    }
    async function unchanged(){
        const current=await page('selfTest.sample()');
        assert.ok(current.same && current.video>initial.video && !current.peers && !current.subscriptions);
        assert.deepEqual(counts(),before);
        assert.ok(!capture.isDestroyed() && await page('media.active && aux.getLocalTracks().length===1'));
        console.log('PAIR_CONTINUITY',JSON.stringify({sent:current.video-initial.video,same:current.same,
            peers:current.peers,subscriptions:current.subscriptions,delta:counts().map((v,i)=>v-before[i])}));
    }
    return {
        open,motion,unchanged,
        async close(){
            await click('close',win.webContents);
            await wait(()=>win.isDestroyed() && page('selfTest.active()===0'),'manual preview close');
            const a=await page('readVideo()');
            let b;
            await wait(async()=>{
                b=await page('readVideo()');
                return b.frames>a.frames && b.bytes>a.bytes;
            },'receiver advances after closing preview');
            assert.ok(b.same && !b.inbound);
            await unchanged();
            console.log('PAIR_CLOSED_RTP',b.bytes-a.bytes,b.frames-a.frames);
        },
        async released(){
            await wait(()=>win.isDestroyed() && capture.isDestroyed() &&
                page("!media.active && $('selfView').hidden && selfTest.ended() && !selfTest.active() && !aux.getLocalTracks().length"),
            'capture, preview and sender released');
            assert.equal(viewers().length,0);
            assert.equal(scenario.captures.size,0);
            assert.deepEqual(counts(),before);
            await page('selfTest.cleanup(); closeVideo()');
            console.log('PAIR_RELEASED',generation);
        }
    };
};

module.exports.pixels=pixels;
