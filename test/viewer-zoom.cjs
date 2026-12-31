// Run with Electron on an isolated display. Only synthetic RGBA frames enter the real viewer.
const { app, BrowserWindow } = require('electron');
const { EventEmitter } = require('node:events');
const assert = require('node:assert/strict');
const { setTimeout:delay } = require('node:timers/promises');
const fs = require('node:fs');
const path = require('node:path');

async function wait(check,label) {
    for (let i=0;i<80;i++) {
        if (await check()) return;
        await delay(40);
    }
    console.log('VIEWER_TIMEOUT',label);
    throw Error(label);
}

async function run() {
    const viewer = require('../app/viewer.cjs')(async()=>{});
    const origin = 'https://fixture.invalid';
    const sender = new EventEmitter();
    let port;
    sender.isDestroyed = ()=>false;
    sender.mainFrame = { url:origin+'/', postMessage(_channel,_message,ports) { [port] = ports; } };
    await viewer.open(sender,origin,{id:'sample',name:'合成测试'});
    const large = BrowserWindow.getAllWindows()[0];
    const wc = large.webContents;
    const js = code=>wc.executeJavaScript(code);
    async function frame(width,height) {
        const bytes = new ArrayBuffer(width*height*4);
        const data = new Uint32Array(bytes);
        for (let i=0;i<data.length;i++) {
            data[i] = i%width%50 < 2 || Math.floor(i/width)%50 < 2 ? 0xffeeddbc : 0xff533822;
        }
        port.postMessage({bytes,init:{format:'RGBA',codedWidth:width,codedHeight:height,
            displayWidth:width,displayHeight:height,timestamp:0}});
        await wait(()=>js('document.querySelector("canvas").width==='+width),'frame');
    }
    async function click(id) {
        const point = await js(`(()=>{
            const r=document.getElementById('${id}').getBoundingClientRect();
            return {x:Math.floor(r.x+r.width/2),y:Math.floor(r.y+r.height/2)};
        })()`);
        for (const type of ['mouseMove','mouseDown','mouseUp']) {
            wc.sendInputEvent({type,...point,button:'left',clickCount:1});
        }
        await delay(90);
    }
    async function shot(name) {
        if (process.env.ZOOM_SHOTS) fs.writeFileSync(path.join(process.env.ZOOM_SHOTS,name+'.png'),(await wc.capturePage()).toPNG());
    }
    await frame(800,400);
    large.focus();
    wc.focus();
    await require('./viewer-pan.cjs')({large,wait,click,shot});
    large.setContentSize(440,312);
    await wait(()=>js('innerWidth===440 && innerHeight===312'),'resize');
    await delay(160);
    wc.debugger.attach();
    const initial = wc.getZoomLevel();
    await js(`window.addEventListener('wheel',e=>window.lastWheel={blocked:e.defaultPrevented,ctrl:e.ctrlKey,x:e.clientX,y:e.clientY}); void 0`);
    const state = ()=>js(`(()=>{
        const canvas=document.querySelector('canvas'),rect=canvas.getBoundingClientRect();
        const main=document.querySelector('main');
        const width=Math.min(rect.width,rect.height*canvas.width/canvas.height);
        const height=width*canvas.height/canvas.width;
        return {width,height,left:rect.x+(rect.width-width)/2,top:rect.y+(rect.height-height)/2,
            sx:main.scrollLeft,sy:main.scrollTop,maxX:main.scrollWidth-main.clientWidth,
            maxY:main.scrollHeight-main.clientHeight,fit:document.querySelector('#fit').textContent,
            cursor:getComputedStyle(canvas).cursor,dpr:devicePixelRatio};
    })()`);
    async function wheel(x,y,deltaY,ctrl=true,mode) {
        wc.focus();
        wc.sendInputEvent({type:'mouseMove',x,y});
        await js('window.lastWheel=null');
        if (mode === undefined) {
            await wc.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseWheel',x,y,deltaX:0,deltaY,modifiers:ctrl?2:0});
        } else {
            await js(`document.elementFromPoint(${x},${y}).dispatchEvent(new WheelEvent('wheel',{
                clientX:${x},clientY:${y},ctrlKey:true,deltaY:${deltaY},deltaMode:${mode},bubbles:true,cancelable:true
            }))`);
        }
        await wait(()=>js('!!window.lastWheel'),'wheel');
        await delay(70);
        const event = await js('window.lastWheel');
        assert.equal(event.ctrl,ctrl);
        assert.equal(wc.getZoomLevel(),initial);
        return event;
    }
    let worst = 0;
    async function anchored(x,y,delta,mode) {
        const before = await state();
        const event = await wheel(x,y,delta,true,mode);
        assert.ok(event.blocked);
        const after = await state();
        const dx = after.left+(event.x-before.left)*after.width/before.width-event.x;
        const dy = after.top+(event.y-before.top)*after.height/before.height-event.y;
        worst = Math.max(worst,Math.abs(dx),Math.abs(dy));
        assert.ok(worst<=1,'anchor drift '+worst);
        return after;
    }
    assert.equal((await wheel(150,150,-100,false)).blocked,false);
    assert.equal((await wheel(150,56,-100)).blocked,false);
    assert.equal((await wheel(100,25,-100)).blocked,false);
    assert.equal((await state()).fit,'适应');
    const first = await anchored(150,150,-400);
    assert.ok(first.sx>0 && first.sy>0 && first.width>800);
    await shot('pointer');
    wc.sendInputEvent({type:'mouseDown',button:'left',x:180,y:135,clickCount:1});
    await wait(async()=>(await state()).cursor==='grabbing','drag');
    wc.sendInputEvent({type:'mouseMove',x:132,y:110,modifiers:['leftButtonDown']});
    wc.sendInputEvent({type:'mouseUp',button:'left',x:132,y:110,clickCount:1});
    await delay(100);
    const panned = await state();
    assert.ok(panned.sx>first.sx && panned.sy>first.sy);
    const next = await anchored(310,199,-120);
    assert.ok(next.width>first.width);
    const tiny = await anchored(200,180,-0.75,0);
    assert.ok(tiny.width>next.width);
    const line = await anchored(200,180,1,1);
    assert.ok(line.width<tiny.width);
    await anchored(178,151,50);
    large.setContentSize(500,336);
    await wait(()=>js('innerWidth===500 && innerHeight===336'),'resize');
    await delay(150);
    await anchored(224,145,-72);
    await wheel(120,120,-4000);
    assert.equal((await state()).fit,'400%');
    const capped = await state();
    assert.ok((await wheel(120,120,-100)).blocked);
    assert.deepEqual(await state(),capped);
    await wheel(120,120,1000000,true,2);
    const minimum = await state();
    assert.equal(minimum.fit,'25%');
    assert.equal(minimum.sx+minimum.sy,0);
    assert.ok((await wheel(240,170,100)).blocked);
    assert.deepEqual(await state(),minimum);
    await click('fit');
    assert.equal((await state()).fit,'适应');
    await frame(360,720);
    assert.equal((await wheel(30,150,100)).blocked,false);
    await wheel(215,180,-1100);
    const tall = await state();
    assert.ok(tall.maxX>0 && tall.maxY>0);
    assert.ok(tall.sx>=0 && tall.sx<=tall.maxX && tall.sy>=0 && tall.sy<=tall.maxY);
    await frame(800,400);
    const changed = await state();
    assert.ok(Math.abs(changed.sx-changed.maxX/2)<=1 && Math.abs(changed.sy-changed.maxY/2)<=1);
    await click('fit');
    assert.equal((await state()).fit,'适应');
    assert.equal(wc.getZoomLevel(),initial);
    console.log('VIEWER_ZOOM_OK',JSON.stringify({worst,dpr:first.dpr,initial,min:minimum.fit,first:first.fit}));
    wc.debugger.detach();
    port.close();
    viewer.close();
}
app.whenReady().then(run).then(()=>app.exit(0),err=>{
    console.error('VIEWER_FAIL',err.stack.match(/viewer-(?:pan|zoom).cjs:\d+/)?.[0],err.name);
    app.exit(1);
});
