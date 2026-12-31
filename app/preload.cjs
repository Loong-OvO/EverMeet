const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('meeting', {
    open: (url, name, devices) => ipcRenderer.send('join', url, name, devices),
    trust: allow => ipcRenderer.send('trust',allow),
    cancel: () => ipcRenderer.send('cancel-sdk'),
    sites: origin => ipcRenderer.send('sites',origin),
    onSites: fn => ipcRenderer.on('sites',(_,list)=>fn(list)),
    onTrust: fn => ipcRenderer.on('trust',(_,origin)=>fn(origin)),
    onSdk: fn => ipcRenderer.on('sdk',(_,value)=>fn(value)),
    onSdkReady: fn => ipcRenderer.on('sdk-joined',()=>fn()),
    share: options => ipcRenderer.send('share', options),
    stop: () => ipcRenderer.send('stop'),
    leave: () => ipcRenderer.send('leave'),
    action: (type, data) => ipcRenderer.send('control', type, data),
    layout: state => ipcRenderer.send('layout',state),
    fullscreen: enabled => ipcRenderer.send('fullscreen',enabled),
    onFullscreen: callback => ipcRenderer.on('fullscreen', (_,enabled) => callback(enabled)),
    onChrome: callback => ipcRenderer.on('chrome', (_,type,value) => callback(type,value)),
    onRejected: callback => ipcRenderer.on('rejected', (_, key) => callback(key)),
    onKeys: callback => ipcRenderer.on('keys', (_, data) => callback(data)),
    onState: callback => ipcRenderer.on('state', (_, active, message) => callback(active, message)),
    onDevices: callback => ipcRenderer.on("devices", (_, devices) => callback(devices)),
    onMedia: callback => ipcRenderer.on('media', (_, data) => callback(data))
});
