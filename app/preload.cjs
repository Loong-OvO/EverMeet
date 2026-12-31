const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('meeting', {
    open: (url, name) => ipcRenderer.send('join', url, name),
    share: () => ipcRenderer.send('share'),
    stop: () => ipcRenderer.send('stop'),
    leave: () => ipcRenderer.send('leave'),
    onState: callback => ipcRenderer.on('state', (_, active, message) => callback(active, message))
});
