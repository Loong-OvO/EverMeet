const { createHash } = require('node:crypto');
const { app,session } = require('electron');

// A login partition is never attached to a meeting, even for the same site.
// Serialize cleanup with the next attempt so stale callbacks cannot reopen it.
const partitions = new Map();
const pending = new Set();
function enqueue(slot,result) {
    // The queue must never retain the resolved JWT.
    const settled = result.then(()=>{},()=>{});
    slot.queue = settled;
    pending.add(settled);
    settled.then(()=>pending.delete(settled));
    return result;
}
// Closing the last window must not race a requested erase or the final
// storage cleanup. will-quit runs after the login window has closed.
app.on('will-quit',event=>{
    if (!pending.size) return;
    event.preventDefault();
    Promise.all([...pending]).then(()=>app.quit());
});
function forSite(origin) {
    const url = new URL(origin);
    if (url.protocol !== 'https:' || origin !== url.origin) throw Error('Invalid site');
    if (!partitions.has(origin)) {
        const id = createHash('sha256').update(origin).digest('hex');
        const auth = session.fromPartition('persist:login-'+id,{cache:false});
        auth.setPermissionCheckHandler(()=>false);
        auth.setPermissionRequestHandler((_wc,_type,done)=>done(false));
        auth.setDevicePermissionHandler(()=>false);
        auth.on('will-download',event=>event.preventDefault());
        auth.webRequest.onBeforeRequest((_details,cb)=>cb({cancel:true}));
        partitions.set(origin,{auth,queue:Promise.resolve(),generation:0});
    }
    return partitions.get(origin);
}
async function clean(auth,all) {
    await auth.closeAllConnections();
    await auth.clearAuthCache();
    if (all) await auth.clearData();
    else await auth.clearStorageData({storages:['filesystem','indexdb','localstorage','shadercache','serviceworkers','cachestorage']});
    await auth.clearCache();
    await auth.cookies.flushStore();
}
function clearLogin(origin) {
    const slot = forSite(origin);
    slot.generation++;
    slot.blocked = true;
    slot.cancel?.();
    const version = slot.generation;
    const result = slot.queue.then(async()=>{
        await clean(slot.auth,true);
        if (version === slot.generation) slot.blocked = false;
    });
    return enqueue(slot,result);
}
function withLogin(origin,signal,run) {
    const slot = forSite(origin);
    const version = slot.generation;
    const result = slot.queue.then(async()=>{
        const stale = ()=>signal.aborted || slot.generation !== version;
        if (slot.blocked || stale()) throw Error('CANCEL');
        const attempt = new AbortController();
        slot.cancel = ()=>attempt.abort();
        try {
            await clean(slot.auth,false);
            if (stale()) throw Error('CANCEL');
            const token = await run(slot.auth,AbortSignal.any([signal,attempt.signal]));
            if (stale()) throw Error('CANCEL');
            return token;
        } finally {
            slot.cancel = undefined;
            slot.auth.webRequest.onBeforeRequest((_details,cb)=>cb({cancel:true}));
            slot.auth.webRequest.onHeadersReceived(null);
            await clean(slot.auth,false);
            if (stale()) throw Error('CANCEL');
        }
    });
    return enqueue(slot,result);
}
module.exports = {withLogin,clearLogin};
