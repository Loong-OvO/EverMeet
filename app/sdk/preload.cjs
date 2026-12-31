const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('client',{
    device:(kind,enable)=>ipcRenderer.invoke('sdk-device',kind,enable),
    start:()=>ipcRenderer.invoke('sdk-start'),
    state:value=>ipcRenderer.send('sdk-state',value)
});
