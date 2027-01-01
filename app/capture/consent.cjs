const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {randomUUID}=require('node:crypto');

// Device names stay in this disposable local document. The SDK gets a mode
// only. Each prompt owns its IPC listener, document, nonce and expiry.
function consent({parent,signal,current,outputs,video,en},{BrowserWindow}=require('electron')) {
    if (signal.aborted || !current() || parent.isDestroyed()) return false;
    const id=randomUUID();
    const file=path.join(__dirname,'consent.html');
    const url=pathToFileURL(file).href;
    const win=new BrowserWindow({parent,modal:true,show:false,width:490,height:outputs?410:310,
        minWidth:360,minHeight:outputs?380:270,backgroundColor:'#141414',autoHideMenuBar:true,
        webPreferences:{partition:'consent-'+id,preload:path.join(__dirname,'consent-preload.cjs'),
            sandbox:true,webSecurity:true,contextIsolation:true,nodeIntegration:false,devTools:false}});
    win.removeMenu();
    const page=win.webContents;
    page.setAudioMuted(true);
    page.session.setPermissionRequestHandler((_wc,_p,done)=>done(false));
    page.session.setPermissionCheckHandler(()=>false);
    page.session.setDevicePermissionHandler(()=>false);
    page.setWindowOpenHandler(()=>({action:'deny'}));
    page.on('will-navigate',e=>e.preventDefault());
    return new Promise(resolve=>{
        let settled=false;
        const cancel=()=>finish(false);
        const timer=setTimeout(cancel,30000);
        function finish(result) {
            if (settled) return;
            settled=true;
            clearTimeout(timer);
            signal.removeEventListener('abort',cancel);
            if (!win.isDestroyed()) win.destroy();
            resolve(result);
        }
        signal.addEventListener('abort',cancel,{once:true});
        win.once('closed',cancel);
        page.once('render-process-gone',cancel);
        page.once('unresponsive',cancel);
        win.loadFile(file).then(()=>{
            if (settled || !current() || page.getURL()!==url) return cancel();
            const frame=page.mainFrame;
            page.once('did-start-navigation',cancel);
            page.ipc.once('pw-choice',(event,nonce,value)=>{
                if (settled || nonce!==id || event.sender!==page || event.senderFrame!==frame
                    || page.mainFrame!==frame || frame.url!==url || !win.isVisible() || win.isMinimized()
                    || !current()) return cancel();
                if (!outputs) return finish(value===true);
                finish(outputs.some(s=>s.serial===value)?value:false);
            });
            frame.send('pw-offer',{id,outputs,en,video});
            win.show();
        }).catch(cancel);
    });
}
module.exports={consent};
