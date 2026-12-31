const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('client',{
    notice: kind=>{
        if (['joined','left','host','offline','online','device','permission','error'].includes(kind)) {
            ipcRenderer.send('sdk-notice',kind);
        }
    },
    device:(kind,enable)=>ipcRenderer.invoke('sdk-device',kind,enable),
    attempt:devices=>ipcRenderer.send('sdk-attempt',devices),
    handoff:fn=>ipcRenderer.on('sdk-handoff',(_,action,code)=>fn(action,code)),
    start:()=>ipcRenderer.invoke('sdk-start'),
    state:value=>ipcRenderer.send('sdk-state',value)
});
