const { app, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { create, trusted } = require('./store.cjs');
const { consoleEntry, exception, literal } = require('./messages.cjs');

const panels=new WeakMap();
const owners=new WeakMap();

function bindSDK(panel,wc){
    const state=panels.get(panel);
    if(!state)return;
    owners.set(wc,state);
    const update=()=>{
        if(!wc.isDestroyed()&&wc.getURL()==='https://sdk.invalid/sdk/index.html'){
            wc.send('sdk-debug',state.log.enabled);
        }
    };
    wc.once('did-finish-load',update);
    state.listeners.add(update);
    wc.once('destroyed',()=>state.listeners.delete(update));
}
function trustedConsole(state,wc,url,component){
    wc.on('console-message',event=>{
        event.preventDefault();
        if(!state?.log.enabled||wc.isDestroyed()||event.frame!==wc.mainFrame||wc.getURL()!==url)return;
        const {frame,message,level}=consoleEntry(event);
        state.log.record('console','LOG',component,0,'app',null,frame,message,0,level);
    });
}
function bindViewer(opener,page){
    trustedConsole(owners.get(opener),page,pathToFileURL(path.resolve(__dirname,'../viewer.html')).href,'viewer');
}
function install(panel) {
    const home = pathToFileURL(path.join(__dirname,'../index.html')).href;
    const meta = require('../../package.json');
    const {version,plusBuild} = meta;
    const wc=panel.webContents;
    let timer;
    const log = create(app.getPath('userData'),version,process.platform,plusBuild,meta,event=>{
        if(!timer)timer=setTimeout(()=>{
            timer=null;
            if(!wc.isDestroyed()&&wc.getURL()===home)wc.send('diagnostics-updated');
        },200);
        const stream = ['error','warn'].includes(event.level)?process.stderr:process.stdout;
        if (stream?.writable && !stream.writableNeedDrain) stream.write(JSON.stringify(event)+'\n');
    });
    const state={log,listeners:new Set()};
    panels.set(panel,state);
    owners.set(wc,state);
    trustedConsole(state,wc,home,'panel');
    wc.on('did-finish-load',()=>{ if (wc.getURL()===home) wc.send('build-label',log.label); });
    ipcMain.handle('local-diagnostics',(event,command)=>{
        if (!trusted(panel,event,home)) return null;
        const enabled=log.enabled;
        const snapshot = log.action(command);
        if(enabled!==log.enabled)for(const update of state.listeners)update();
        if (snapshot) snapshot.label=log.label;
        if (snapshot?.report) {
            const name = 'EverMeet-'+Date.now()+'.jsonl';
            try {
                fs.writeFileSync(path.join(app.getPath('downloads'),name),snapshot.report,{flag:'wx',mode:0o600});
                snapshot.saved = name;
            } catch {
                snapshot.saved = false;
            }
            delete snapshot.report;
        }
        return snapshot;
    });
    wc.on('render-process-gone',()=>log.record('renderer','CRASH','panel'));
    const failure=(code,error)=>{
        const [name,frame]=exception(error);
        log.record('main',code,'main',0,'app',null,frame,name,0,'error');
    };
    const fatal=err=>{failure('JS_ERROR',err);app.exit(1);};
    const rejected=err=>failure('UNHANDLED',err);
    process.on('uncaughtException',fatal);
    process.on('unhandledRejection',rejected);
    // Route application-owned console calls through the exact same filter.
    // Offline harnesses use stdout for test assertions, not product logging.
    const original=new Map();
    const harness=!app.isPackaged && (app.getAppPath()!==path.resolve(__dirname,'../..')
        || process.argv.some(arg=>['--offline-sdk','--offline-ui'].includes(arg)));
    if(!harness&&!process.argv.includes('--smoke')){
        for(const method of ['debug','info','log','warn','error']){
            original.set(method,console[method]);
            console[method]=(first)=>{
                if(!log.enabled)return;
                const [name,frame]=exception(first);
                log.record('main','LOG','main',0,'app',null,frame,literal(first)||name,0,method==='log'?'info':method);
            };
        }
    }
    panel.once('closed',()=>{
        log.record('release','OK','main',0,'app',null,null,'Window closed');
        ipcMain.removeHandler('local-diagnostics');
        process.off('uncaughtException',fatal);
        process.off('unhandledRejection',rejected);
        for(const [key,fn] of original)console[key]=fn;
        clearTimeout(timer);
    });
    log.record('main','LOG','main',0,'app',null,null,'Desktop ready',0,'debug');
    return log.record;
}
module.exports=Object.assign(install,{bindSDK,bindViewer});
