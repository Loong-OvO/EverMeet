// Run only with a disposable home, no network, fake devices and headless Ozone.
const { app, BrowserWindow, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {setTimeout:delay} = require('node:timers/promises');
const install = require('../app/diagnostics/main.cjs');
app.commandLine.appendSwitch('ozone-override-screen-size','1440,1000');

async function run() {
    assert.ok(!app.isPackaged && ['headless','use-fake-device-for-media-stream'].every(k=>app.commandLine.hasSwitch(k)));
    assert.ok(!app.commandLine.hasSwitch('no-sandbox'));
    const output = process.env.JITSI_PLUS_UI_SHOTS;
    assert.ok(path.isAbsolute(output));
    app.setPath('downloads',output);
    session.defaultSession.setPermissionRequestHandler((wc,p,done)=>done(false));
    session.defaultSession.setPermissionCheckHandler(()=>false);
    session.defaultSession.webRequest.onBeforeRequest((d,done)=>done({cancel:!d.url.startsWith('file:')}));
    const panel = new BrowserWindow({
        width:820,height:680,frame:false,
        webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,
            preload:path.resolve(__dirname,'../app/preload.cjs')}
    });
    const record = install(panel);
    const wc = panel.webContents;
    wc.setWindowOpenHandler(()=>({action:'deny'}));
    wc.on('will-navigate',e=>e.preventDefault());
    await panel.loadFile(path.resolve(__dirname,'../app/index.html'));
    const js = code=>wc.executeJavaScript(code,true);
    const click = async id=>{
        const [x,y] = await js(`(async()=>{
            const el=document.getElementById('${id}');
            el.scrollIntoView({block:'nearest'});
            await new Promise(resolve=>requestAnimationFrame(resolve));
            const r=el.getBoundingClientRect();
            const x=Math.floor(r.x+r.width/2),y=Math.floor(r.y+r.height/2);
            return el.contains(document.elementFromPoint(x,y)) ? [x,y] : [-1,-1];
        })()`);
        assert.ok(x>0 && y>0,id);
        for (const type of ['mouseMove','mouseDown','mouseUp']) wc.sendInputEvent({type,x,y,button:'left',clickCount:1});
        await delay(280);
    };
    async function shot(name) {
        assert.ok(await js('diagnostics.scrollWidth <= diagnostics.clientWidth && diagRows.scrollWidth <= diagRows.clientWidth'));
        fs.writeFileSync(path.join(output,name+'.png'),(await wc.capturePage()).toPNG());
    }

    record('login','BEGIN');
    record('callback','OK');
    record('sdk','OK');
    record('connect','OK');
    record('xmpp','AUTH');
    record('exception',new Error('SYNTHETIC_PRIVATE'));
    await click('debug');
    assert.equal(await js("window.meeting.diagnostics('unknown')"),null);
    assert.ok(await js('diagRows.textContent.includes("AUTH") && !diagRows.textContent.includes("SYNTHETIC")'));
    await shot('history');
    await click('diagExport');
    const file = await js('diagStatus.textContent.split(" ").at(-1)');
    assert.match(file,/^Jitsi-Plus-\d+\.json$/);
    const report = fs.readFileSync(path.join(output,file),'utf8');
    assert.doesNotMatch(report,/SYNTHETIC/);
    assert.equal(JSON.parse(report)[1].code,'AUTH');
    panel.setContentSize(400,490);
    await delay(250);
    await shot('narrow');
    await click('diagToggle');
    assert.ok(await js('!diagToggle.checked && diagExport.disabled && !diagRows.childElementCount'));
    await shot('off');
    await click('diagToggle');
    await click('diagClear');
    await click('diagClear');
    assert.ok(await js('!diagRows.childElementCount'));
    for (const type of ['keyDown','keyUp']) wc.sendInputEvent({type,keyCode:'Escape'});
    await delay(250);
    assert.ok(await js('!diagnostics.open'));
}

app.whenReady().then(run).then(()=>app.exit(0),err=>{
    console.error('DIAG_CHECK_FAILED',err.stack?.match(/diagnostics-electron.cjs:(\d+)/)?.[1]);
    app.exit(1);
});
