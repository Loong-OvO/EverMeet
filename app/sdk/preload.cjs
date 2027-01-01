const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('client',{
    members:(id,open)=>open&&!navigator.userActivation.isActive?Promise.resolve(false):ipcRenderer.invoke('member-window',id,open),
    preference:(key,value)=>ipcRenderer.invoke('ui-preference',key,value),
    share:(command,data)=>['start','watch','selfView'].includes(command) && !navigator.userActivation.isActive
        ? Promise.resolve(false) : ipcRenderer.invoke('sdk-share',command,data),
    view:fn=>ipcRenderer.on('sdk-view',(_,action,data)=>fn(action,data)),
    shareEnded:fn=>ipcRenderer.on('sdk-share-ended',(_,id,message,kind)=>fn(id,message,kind)),
    hidden:fn=>ipcRenderer.on('sdk-hidden',(_,value)=>fn(value)),
    notice: kind=>{
        if (['joined','left','host','offline','online','device','permission','error'].includes(kind)) {
            ipcRenderer.send('sdk-notice',kind);
        }
    },
    device:(kind,enable)=>ipcRenderer.invoke('sdk-device',kind,enable),
    attempt:devices=>ipcRenderer.send('sdk-attempt',devices),
    handoff:fn=>ipcRenderer.on('sdk-handoff',(_,action,code)=>fn(action,code)),
    invite:()=>navigator.userActivation.isActive?ipcRenderer.invoke('sdk-invite'):Promise.resolve(false),
    checkpoint:value=>ipcRenderer.send('sdk-checkpoint',value),
    fullscreen:fn=>ipcRenderer.on('sdk-full',(_,value)=>fn(value===true)),
    start:()=>ipcRenderer.invoke('sdk-start'),
    debug:fn=>ipcRenderer.on('sdk-debug',(_,enabled)=>fn(enabled===true)),
    trace:(stage,code,detail,level,frame)=>ipcRenderer.send('sdk-trace',stage,code,detail,level,frame),
    state:value=>ipcRenderer.send('sdk-state',value)
});


if (process.isMainFrame) {
    window.addEventListener('message', async event => {
        const { type, id } = event.data || {};
        if (event.source !== window || event.origin !== location.origin || type !== 'plus-pick'
            || typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) return;
        const ok = navigator.userActivation.isActive
            && await ipcRenderer.invoke('plus-pick', id).catch(() => false);
        if (!ok) window.postMessage({ type:'plus-denied', id }, location.origin);
    });
    ipcRenderer.on('plus-port', (event, { origin, type, id, constraints, target }) => {
        if (origin === location.origin) window.postMessage({ type, id, constraints, target }, origin, event.ports);
        else event.ports[0]?.close();
    });
}
