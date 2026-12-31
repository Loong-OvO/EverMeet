// Sandboxed conference preload. No IPC or device API is exposed to the page.
const { ipcRenderer } = require('electron');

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
