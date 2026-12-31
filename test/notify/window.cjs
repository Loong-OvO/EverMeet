const { app, BrowserWindow, WebContentsView, session } = require('electron');
const assert = require('node:assert/strict');
const { setTimeout:wait } = require('node:timers/promises');
const fs = require('node:fs');
const path = require('node:path');

async function verifyView(win) {
    const { bindNotifications } = require('../../app/sdk/notify/native.cjs');
    const { EventEmitter } = require('node:events');
    let item;
    class Fake extends EventEmitter {
        static isSupported() { return true; }
        show() { item = this; }
        close() { this.closed = true; }
    }
    const view = new WebContentsView({webPreferences:{
        sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(__dirname,'preload.cjs')
    }});
    win.contentView.addChildView(view);
    const wc = view.webContents;
    const entry = require('node:url').pathToFileURL(path.join(__dirname,'index.html')).href;
    const dispose = bindNotifications(win,view,f=>f === wc.mainFrame && f.url === entry,Fake);
    win.hide();
    await wait(160);
    assert.ok(!win.isFocused());
    await wc.loadURL(entry);
    await wait(200);
    assert.ok(item);
    dispose();
    assert.ok(item.closed);
    win.contentView.removeChildView(view);
    wc.close();
}

async function run() {
    session.defaultSession.webRequest.onBeforeRequest((details,done)=>{
        done({cancel:!details.url.startsWith('file:')});
    });
    const win = new BrowserWindow({width:680,height:430,frame:false,
        webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
    const wc = win.webContents;
    const js = script=>wc.executeJavaScript(script);
    const shot = async name=>{
        const image = await wc.capturePage();
        fs.writeFileSync(path.join(process.env.NOTICE_SHOTS,name+'.png'),image.toPNG());
    };
    await win.loadFile(path.join(__dirname,'index.html'));
    await wait(360);
    assert.ok(await js("document.activeElement.id === 'demo' && document.querySelectorAll('.meeting-notice').length === 3"));
    const reduced = app.commandLine.hasSwitch('force-prefers-reduced-motion');
    assert.equal(await js("getComputedStyle(document.querySelector('.meeting-notice')).animationName"),reduced ? 'none' : 'notice-in');
    await shot(reduced ? 'reduced' : 'wide');
    win.setContentSize(320,300);
    // Wait for the compositor to deliver the resize to the renderer.
    for(let i=0;i<40 && !await js('innerWidth===320 && innerHeight===300');i++)await wait(50);
    assert.ok(await js(`(()=>{
        const box=document.querySelector('aside').getBoundingClientRect();
        return innerWidth===320 && innerHeight===300 && innerWidth-box.right===16
            && innerHeight-box.bottom===84 && box.bottom<document.querySelector('nav').getBoundingClientRect().top;
    })()`));
    await shot('narrow');
    const {x,y} = await js(`(()=>{
        const b=document.querySelector('aside button').getBoundingClientRect();
        return {x:Math.round(b.x+16),y:Math.round(b.y+16)};
    })()`);
    wc.focus();
    for (const type of ['mouseMove','mouseDown','mouseUp']) {
        wc.sendInputEvent({type,x,y,button:'left',clickCount:1});
    }
    await wait(290);
    assert.ok(await js("!document.querySelector('.success') && !!document.querySelector('.error')"));
    for (const type of ['keyDown','keyUp']) wc.sendInputEvent({type,keyCode:'Tab'});
    await wait(90);
    assert.ok(await js("document.activeElement.matches('aside button')"));
    for (const type of ['keyDown','keyUp']) wc.sendInputEvent({type,keyCode:'Space'});
    await wait(300);
    assert.ok(await js("!document.querySelector('.error')"));
    await shot('dismissed');
    await wait(2600);
    assert.ok(await js("!document.querySelector('.meeting-notice')"));
    // Ozone headless has no window manager. Exercise fixed controls there,
    // and verify actual fullscreen under the virtual KWin session.
    const desktop = !app.commandLine.hasSwitch('headless');
    if (desktop) win.setFullScreen(true);
    else win.setContentSize(1024,720);
    await wait(300);
    await js("document.body.classList.add('fixed');document.getElementById('demo').click()");
    await wait(300);
    if (desktop) assert.ok(win.isFullScreen());
    assert.ok(await js(`(()=>{
        const box = document.querySelector('.meeting-notice').getBoundingClientRect();
        return innerWidth-box.right === 16 && innerHeight-box.bottom === 84 && box.bottom < document.querySelector('nav').getBoundingClientRect().top;
    })()`));
    await shot(desktop ? 'full' : 'fixed');
    win.setFullScreen(false);
    await verifyView(win);
    console.log('PASS view IPC, fake native, isolated renderer, focus, narrow, mouse, keyboard, expiry');
}
app.whenReady().then(run).then(()=>app.exit(0),err=>{ console.error('fixture failed',err.stack.match(/window.cjs:[0-9]+/)?.[0]); app.exit(1); });
