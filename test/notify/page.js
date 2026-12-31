import { mountNotices } from '../../app/sdk/notify/notices.js';
const demo = document.querySelector('#demo');
const notices = mountNotices();
demo.focus();
notices.host(true);
notices.emit('permission');
for (let n = 0; n < 20; n++) notices.emit('joined');
demo.onclick = ()=>notices.emit('offline');
