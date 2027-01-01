const assert=require('node:assert/strict');
const {BrowserWindow}=require('electron');
const {setTimeout:delay}=require('node:timers/promises');
const {execFileSync}=require('node:child_process');
const path=require('node:path');

module.exports=async function({win,wc,at,page,wait,click,snap,input,output,scenario,shot}){
    const windows=()=>BrowserWindow.getAllWindows().filter(w=>w.webContents.getURL().endsWith('/members.html'));
    const back=async label=>{
        await wait(()=>!windows().length&&!win.isMinimized()&&win.isVisible()&&win.isMaximized(),label);
        await delay(450);
        assert.ok(await page('joined&&conference===window.originalRoom&&local.size===2&&testSources.every(t=>t.readyState==="live")'));
    };
    await click('audio',wc);
    await click('video',wc);
    await wait(()=>page('local.size===2'),'virtual tracks');
    await page(`window.originalRoom=conference;
        window.constraintsSeen=[];
        const request=conference.setReceiverConstraints.bind(conference);
        conference.setReceiverConstraints=r=>{
            window.constraintsSeen.push(r.constraints['sample-v0']?.maxHeight);
            return request(r);
        };void 0`);
    await page('('+require('./sdk-media.cjs').toString()+')()');
    const inspect=()=>page(`(async()=>{
        const pc=window.controls.connection();
        const rows=[...(await pc.getStats()).values()].filter(r=>r.type==='inbound-rtp');
        const video=rows.find(r=>r.kind==='video'),audio=rows.find(r=>r.kind==='audio');
        return {count:pc.getReceivers().length,playing:[...document.querySelectorAll('audio')].filter(a=>!a.muted&&!a.paused).length,
            requested:window.constraintsSeen.at(-1),ssrc:video.ssrc,frames:video.framesDecoded,video:video.bytesReceived,audio:audio.bytesReceived};
    })()`);
    const preview=await require('./sdk-compact-preview.cjs')({win,wc,click,wait,scenario,page,shot});
    await snap('compact-before');
    await at('mixButton');
    assert.ok(await page("$('mixer').open && !$('memberFloat')"));
    await click('mixClose',wc);
    const open=async()=>{
        await at('compactMembers');
        await wait(()=>win.isMinimized()&&windows().length===1,'compact ready');
        const floating=windows()[0];
        await wait(()=>floating.webContents.executeJavaScript("document.querySelectorAll('canvas[data-ready]').length===2"),'two member frames');
        assert.ok(floating.webContents.isAudioMuted());
        assert.equal(await floating.webContents.executeJavaScript("getComputedStyle(document.querySelector('main')).userSelect"),'none');
        assert.ok(await floating.webContents.executeJavaScript("!document.querySelector('audio,video')"));
        return floating;
    };
    const floating=await open();
    const first=await inspect();
    await delay(1500);
    const after=await inspect();
    assert.equal(first.ssrc,after.ssrc);
    assert.equal(after.count,2);
    assert.equal(after.playing,1);
    assert.equal(after.requested,2160);
    assert.ok(after.frames>first.frames&&after.audio>first.audio&&after.video>first.video);
    console.log('COMPACT_RTP_OK',JSON.stringify({video:after.video-first.video,audio:after.audio-first.audio,
        frames:after.frames-first.frames,playing:after.playing,receivers:after.count}));
    await preview.closeWhileCompact();
    assert.ok(win.isMinimized() && floating.isVisible());
    const pos=floating.getContentBounds();
    input(pos.x+18,pos.y+15);
    await delay(450);
    assert.ok(floating.isFocused());
    const xid=String(floating.getNativeWindowHandle().readUInt32LE());
    execFileSync('import',['-window',xid,path.join(output,'compact-live.png')],{timeout:5000});
    await click('back',floating.webContents);
    await back('return to maximized');
    await snap('compact-return');
    await preview.stop();
    // Return, then re-enter through the sole meeting control.
    assert.ok(await page("!$('memberFloat') && document.querySelectorAll('#compactMembers').length===1"));
    const reused=await open();
    assert.notEqual(floating,reused);
    win.restore();
    await wait(()=>!win.isMinimized()&&win.isVisible(),'task switch to main meeting');
    await delay(500);
    await at('compactMembers');
    await wait(()=>windows().length===1&&win.isMinimized(),'reuse from top bar');
    assert.equal(windows()[0],reused);
    reused.close();
    await back('direct close');
    const crash=await open();
    crash.webContents.forcefullyCrashRenderer();
    await back('crash recovery');
    await snap('compact-crash-recovered');
    const original=BrowserWindow.prototype.loadFile;
    try{
        BrowserWindow.prototype.loadFile=async function(file,...args){
            if(path.basename(file)==='members.html')throw Error('fixture');
            return original.call(this,file,...args);
        };
        await at('compactMembers');
        await wait(()=>page("document.querySelector('.meeting-notices').textContent.includes('无法打开成员悬浮窗')"),'open rejected');
        await back('open failure');
        await snap('compact-failure');
    } finally {BrowserWindow.prototype.loadFile=original;}
    await page('endLoop()');
    // stop() deletes the local map entry before the SDK finishes disposing.
    // Finish each toggle before the next one and before testing F6 focus.
    await click('video',wc);
    await wait(()=>page("!local.has('video') && !busy.has('video')"),'camera released');
    await click('audio',wc);
    await wait(()=>page("!local.size && !busy.size && !$('audio').disabled"),'virtual tracks stopped');
    console.log('COMPACT_RECOVERY_OK');
};
