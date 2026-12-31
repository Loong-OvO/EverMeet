const { BrowserWindow, MessageChannelMain } = require('electron');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { sameOrigin } = require('./policy.cjs');

module.exports = function viewer(tell, hotkeys, visibility) {
    let current;
    function close() {
        if (current && !current.isDestroyed()) current.destroy();
    }
    async function open(wc, origin, {id,identity,owner,name,floating=false}) {
        const frame = wc.mainFrame;
        if (typeof id !== 'string' || !id || typeof name !== 'string' || !sameOrigin(frame.url,origin)) throw Error();
        close();
        const nonce = randomUUID();
        const win = current = new BrowserWindow({
            width:960, height:610, minWidth:380, minHeight:280, show:false, autoHideMenuBar:true,
            backgroundColor:'#141414', webPreferences:{
                partition:'viewer-' + nonce, sandbox:true, contextIsolation:true, nodeIntegration:false,
                webSecurity:true, preload:path.join(__dirname,'ui-dist/viewer.js')
            }
        });
        win.removeMenu();
        const page = win.webContents;
        require('./diagnostics/main.cjs').bindViewer(wc,page);
        page.setAudioMuted(true);
        hotkeys?.listen(page);
        if (visibility) {
            if (floating) {
                win.setSize(440,320);
                win.setAlwaysOnTop(true);
            }
            for (const event of ['show','hide','minimize','restore']) win.on(event,()=>{
                if (win===current && !win.isDestroyed()) visibility(nonce,win.isVisible() && !win.isMinimized());
            });
        }
        page.session.setPermissionRequestHandler((_wc,_permission,done) => done(false));
        page.session.setPermissionCheckHandler(() => false);
        page.session.on('will-download', e => e.preventDefault());
        page.on('will-navigate', e => e.preventDefault());
        page.setWindowOpenHandler(() => ({action:'deny'}));
        const end = () => { if (win === current) close(); };
        page.on('render-process-gone',end);
        page.on('unresponsive',end);
        wc.once('destroyed',end);
        const connected = () => win === current && !wc.isDestroyed() && frame === wc.mainFrame && sameOrigin(frame.url,origin);
        win.once('closed', () => {
            wc.off('destroyed',end);
            if (win === current) current = undefined;
            if (!wc.isDestroyed() && frame === wc.mainFrame) tell(wc,'endView',nonce).catch(() => {});
        });
        try {
            await win.loadFile(path.join(__dirname,'viewer.html'));
            if (!connected()) return end();
            await tell(wc,'detach',{id,identity,owner,nonce});
            if (!connected()) return end();
            // Only a video frame port crosses from the remote page. No second
            // conference, sound output, IPC commands or navigation rights.
            const {port1,port2} = new MessageChannelMain();
            frame.postMessage('plus-port',{origin,type:'plus-view',id:nonce},[port1]);
            page.postMessage('viewer-port',name.slice(0,120),[port2]);
            win.show();
        } catch (err) {
            end();
            throw err;
        }
    }
    return {open,close};
};
