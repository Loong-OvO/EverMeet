const { app, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { create, trusted } = require('./store.cjs');

module.exports = function install(panel) {
    const home = pathToFileURL(path.join(__dirname,'../index.html')).href;
    const meta = require('../../package.json');
    const {version,plusBuild} = meta;
    const log = create(app.getPath('userData'),version,process.platform,plusBuild,meta,event=>{
        const stream = ['error','warn'].includes(event.level)?process.stderr:process.stdout;
        if (stream?.writable && !stream.writableNeedDrain) stream.write(JSON.stringify(event)+'\n');
    });
    const wc = panel.webContents;
    wc.on('console-message',event=>{
        event.preventDefault();
        if (['warning','error'].includes(event.level)) {
            log.record('console',event.level==='error'?'PAGE_ERROR':'PAGE_WARN','panel');
        }
    });
    wc.on('did-finish-load',()=>{ if (wc.getURL()===home) wc.send('build-label',log.label); });
    ipcMain.handle('local-diagnostics',(event,command)=>{
        if (!trusted(panel,event,home)) return null;
        const state = log.action(command);
        if (state) state.label=log.label;
        if (state?.report) {
            const name = 'Jitsi-Plus-'+Date.now()+'.json';
            try {
                fs.writeFileSync(path.join(app.getPath('downloads'),name),state.report,{flag:'wx',mode:0o600});
                state.saved = name;
            } catch {
                state.saved = false;
            }
            delete state.report;
        }
        return state;
    });
    panel.once('closed',()=>ipcMain.removeHandler('local-diagnostics'));
    panel.webContents.on('render-process-gone',()=>log.record('exception','UNKNOWN'));
    panel.on('closed',()=>log.record('release','OK'));
    return log.record;
};
