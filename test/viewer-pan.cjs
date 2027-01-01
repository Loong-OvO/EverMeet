const assert = require('node:assert/strict');
const {setTimeout:delay} = require('node:timers/promises');

// Real first-party viewer, receiving the SDK fixture's decoded frames.
module.exports = async ({large,click,shot,wait})=>{
    const wc = large.webContents;
    const state = ()=>wc.executeJavaScript(`(()=>{
        const box=document.querySelector('main'),canvas=document.querySelector('canvas');
        return {x:box.scrollLeft,y:box.scrollTop,maxX:box.scrollWidth-box.clientWidth,
            maxY:box.scrollHeight-box.clientHeight,cursor:getComputedStyle(canvas).cursor,
            fit:document.getElementById('fit').textContent};
    })()`);
    async function resize(w,h) {
        large.setContentSize(w,h);
        await wait(()=>wc.executeJavaScript('innerWidth==='+w+' && innerHeight==='+h),'viewer size');
        await delay(100);
    }
    function mouse(type,x,y) {
        wc.sendInputEvent({type,x,y,button:'left',clickCount:1,modifiers:type==='mouseMove'?['leftButtonDown']:[]});
    }
    async function drag(reverse,finish=true) {
        const start=reverse?[20,70]:[415,285], end=reverse?[415,285]:[20,70];
        mouse('mouseDown',...start);
        await wait(async()=>(await state()).cursor==='grabbing','pointer capture');
        mouse('mouseMove',...end);
        if (finish) mouse('mouseUp',...end);
        await delay(80);
        return state();
    }
    assert.equal(await wc.executeJavaScript("getComputedStyle(document.querySelector('header strong')).userSelect"),'none');
    await resize(440,312);
    for (let i=0;i<4 && !(await state()).maxY;i++) await click('plus',wc);
    const initial=await state();
    assert.ok(initial.maxX>0 && initial.maxY>0 && initial.cursor==='grab');
    const far=await drag(false);
    assert.equal(far.x,far.maxX);
    assert.equal(far.y,far.maxY);
    assert.equal(far.cursor,'grab');
    await shot('pan-bottom-right',wc);
    const near=await drag(true,false);
    assert.equal(near.x,0);
    assert.equal(near.y,0);
    await wc.executeJavaScript('window.dispatchEvent(new Event("blur"));void 0');
    mouse('mouseUp',415,285);
    assert.equal((await state()).cursor,'grab');
    await shot('pan-top-left',wc);
    await resize(440,600);
    const single=await drag(false);
    assert.ok(single.x>0 && single.maxY===0 && single.y===0);
    await click('minus',wc);
    const smaller=await state();
    assert.ok(smaller.x<=smaller.maxX && smaller.y===0);
    await resize(980,652);
    const wider=await state();
    assert.ok(wider.x===0 && wider.y===0 && wider.cursor!=='grab');
    await click('fit',wc);
    const reset=await state();
    assert.ok(reset.fit==='适应' && reset.maxX===0 && reset.maxY===0);
    await shot('pan-fit',wc);
    console.log('VIEWER_PAN_OK',far.maxX,far.maxY,single.maxX);
};
