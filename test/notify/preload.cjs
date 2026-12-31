const { ipcRenderer } = require('electron');
window.addEventListener('DOMContentLoaded',()=>ipcRenderer.send('sdk-notice','device'),{once:true});
