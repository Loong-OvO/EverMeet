const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('meeting', {
    open: (url, name, devices) => ipcRenderer.send('join', url, name, devices),
    share: options => ipcRenderer.send('share', options),
    stop: () => ipcRenderer.send('stop'),
    leave: () => ipcRenderer.send('leave'),
    action: (type, data) => ipcRenderer.send('control', type, data),
    layout: (y, side) => ipcRenderer.send('layout', y, side),
    onRejected: callback => ipcRenderer.on('rejected', (_, key) => callback(key)),
    onKeys: callback => ipcRenderer.on('keys', (_, data) => callback(data)),
    onState: callback => ipcRenderer.on('state', (_, active, message) => callback(active, message)),
    onDevices: callback => ipcRenderer.on("devices", (_, devices) => callback(devices)),
    onMedia: callback => ipcRenderer.on('media', (_, data) => callback(data))
});
