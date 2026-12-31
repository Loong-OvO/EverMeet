const { app, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { create, trusted } = require('./store.cjs');

module.exports = function install(panel) {
    const home = pathToFileURL(path.join(__dirname,'../index.html')).href;
    const {version,plusBuild} = require('../../package.json');
    const log = create(app.getPath('userData'),version,process.platform,plusBuild);
    ipcMain.handle('local-diagnostics',(event,command)=>{
        if (!trusted(panel,event,home)) return null;
        const state = log.action(command);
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
