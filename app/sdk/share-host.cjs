const {soundPreference} = require('../preferences.cjs');
const {randomUUID} = require('node:crypto');
const {broker,installDisplay,systemPicker} = require('../capture/display.cjs');
const {profile,systemSession} = require('../capture/session.cjs');
const {capability} = require('../capture/audio.cjs');
const {guestPosts} = require('./guest-post.cjs');
const {transport} = require('./transport.cjs');
const sender = require('../capture/sender.cjs');
const {bindings} = require('../control.cjs');

// Only bundled, origin-independent helpers are served to the SDK main frame.
const {receiveGuard}=require('../capture/receive.cjs');
const {literal,safeFrame,exception}=require('../diagnostics/messages.cjs');
const selfView = require('./self-view.cjs');
const library = [selfView,installDisplay,sender,bindings,receiveGuard,literal,safeFrame,exception].map(fn=>fn.toString()).join('\n');
function install({wc,panel,local,target,name,domains,trusted,enabled,canPreview,fixture,signal,log=()=>{}}) {
    const electron = require('electron');
    const devices = fixture ? fixture.capture : electron;
    let current, attempt=0;
    const notify = (action,data)=>{
        if (!signal.aborted && !wc.isDestroyed() && trusted(wc.mainFrame)) wc.send('sdk-view',action,data);
    };
    const viewer = require('../viewer.cjs')(async(_,action,data)=>notify(action,data),null,
        (nonce,visible)=>notify('visible',{nonce,visible}));
    // Independent window and port. Never replace a remote watch session.
    const preview = require('../viewer.cjs')(async(_,action,data)=>notify('self-'+action,data),null,
        (nonce,visible)=>notify('self-visible',{nonce,visible}),true);
    // Release media immediately. Permit only the old BOSH session to send
    // unavailable/terminate while the SDK leaves, never a new allocation.
    const retiring = new Map();
    function release(share) {
        clearTimeout(share.timeout);
        retiring.delete(share.id);
        share.abort.abort();
    }
    const valid = () => current && !signal.aborted && !wc.isDestroyed() && enabled() && trusted(wc.mainFrame);
    function loseSound(share,message) {
        if (share!==current || share.muted) return;
        if (!share.options.video || !picker.live) return stop(message);
        log('sound','ISOLATION');
        share.muted = true;
        share.audio?.stop();
        if (!wc.isDestroyed()) wc.send('sdk-share-ended',share.id,message,'audio');
    }
    function stop(message,kind) {
        const old = current;
        if (!old) return;
        log('share',message?'HALTED':'SHARE_OFF');
        current = undefined;
        preview.close();
        if (old.pipe?.hasSid && !signal.aborted && enabled()) {
            retiring.set(old.id,old);
            old.timeout = setTimeout(()=>release(old),1200);
        } else release(old);
        // Deliver the reason before the display port closes and fires ended.
        if (message && !wc.isDestroyed()) wc.send('sdk-share-ended',old.id,message,kind);
        old.audio?.stop();
        picker?.stop();
    }
    const picker = devices && broker({wc,win:panel,origin:local,site:target.origin,
        allowed:()=>Boolean(valid() && current.options.video),
        trace:(code,frame,message,level)=>log('portal',code,frame,message,undefined,level),
        report:message=>stop(message),ended:message=>stop(message || '画面采集已停止。')},devices);
    signal.addEventListener('abort',()=>{
        stop();
        viewer.close();
        for (const share of retiring.values()) release(share);
    },{once:true});
    wc.ipc.handle('sdk-share',(event,command,data)=>{
        if (event.sender!==wc || !trusted(event.senderFrame) || !enabled() || !devices) return false;
        if (command === 'selfView') {
            if (event.senderFrame!==wc.mainFrame || !canPreview() || !valid()
                || data?.id!==current.id || typeof data.en!=='boolean' || !current.options.video || !picker.live) return false;
            const share=current;
            return preview.open(wc,local,{id:share.id,en:data.en,name:data.en?'My share (local preview)':'我的共享（本机预览）',
                valid:()=>current===share && canPreview() && valid() && !!picker.live}).then(()=>true,()=>false);
        }
        if (command === 'watch') {
            if (!/^[a-f0-9-]{36}$/.test(data?.id) || typeof data.floating!=='boolean') return false;
            return viewer.open(wc,local,{id:data.id,name:'共享画面',floating:data.floating}).then(()=>true,()=>false);
        }
        if (command === 'info') {
            const sound = soundPreference();
            return {...(fixture ? fixture.info() : capability()),sound,portal:systemPicker(),linux:process.platform==='linux' && !fixture};
        }
        if (command === 'quality') return !!data && !!soundPreference(data);
        if (command === 'start') {
            if (!canPreview() || current || !data || data.tone || typeof data.independent !== 'boolean') return false;
            let options;
            try { options = profile(data); } catch { return false; }
            if (options.systemAudio && !(fixture ? fixture.info() : capability()).available) return false;
            const abort = new AbortController();
            const id = randomUUID();
            current = {id,options,abort,attempt:++attempt,en:data.en===true};
            if (data.independent) {
                current.pipe = transport(target,name,abort.signal,fixture?.guestPost);
                current.pipe.restrictGuest(domains);
                const share=current;
                share.post=guestPosts({
                    pipe:share.pipe, active:()=>current===share && valid() && !abort.signal.aborted,
                    published:()=>share.published,
                    trace:(code,detail)=>log('guest',code,null,detail,share.attempt,
                        code==='GUEST_POST'?'error':code==='GUEST_RETRY'?'warn':'info'),
                    halt:cause=>stop(cause,'signaling')
                });
            }
            log('share',options.video ? options.systemAudio?'COMBINED':'SCREEN_ONLY':'AUDIO_ONLY');
            if (options.video) picker.arm(options);
            return {id,options};
        }
        if (!valid() || current.id !== data) return false;
        if (command === 'published' && current.pipe) {
            current.published=true;
            return true;
        }
        if (command === 'mute') {
            current.muted = true;
            current.audio?.stop();
            return true;
        }
        if (command === 'stop') { stop(); return true; }
        if (command !== 'sound' || !current.options.systemAudio || current.audio || current.muted
            || (current.options.video && !picker.live)) return false;
        const share = current;
        const active=()=>valid() && current===share && share.attempt===attempt && !share.muted
            && !panel.isDestroyed() && (!share.options.video || picker.live);
        share.audio = systemSession({wc,win:panel,origin:local,site:target.origin,
            valid:active, channelId:share.id,
            linux:process.platform==='linux'?{video:share.options.video,en:share.en,mode:type=>{
                if (active() && type==='PW_MIX') notify('mixed',share.id);
            }}:undefined,
            trace:(code,message)=>log(code.startsWith('NATIVE')?'helper':'sound',code,null,message,share.attempt),
            failed:message=>loseSound(share,message)},devices,fixture?.pcm);
        return true;
    });
    async function post(req) {
        const url = new URL(req.url);
        const id = url.pathname.slice('/share-bind/'.length);
        const share = current?.id===id ? current : retiring.get(id);
        if (share?.pipe && !url.search && enabled() && !wc.isDestroyed() && trusted(wc.mainFrame)) {
            if (share===current) return share.post(req);
            // Retired sessions can only send their validated leave. Never
            // retry or report a failure on a new share.
            try {
                return await share.pipe.post(Buffer.from(await req.arrayBuffer()),'',true);
            } catch { /* best-effort leave */ }
            return new Response(null,{status:410});
        }
        return new Response(null,{status:403});
    }
    return {post,stop,closePreview:preview.close};
}
module.exports = {install,library};
