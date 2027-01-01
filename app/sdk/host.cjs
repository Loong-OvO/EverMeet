const { WebContentsView,clipboard } = require('electron');
const { randomUUID } = require('node:crypto');
const { request, transport } = require('./transport.cjs');
const path = require('node:path');
const fs = require('node:fs/promises');
const { canCapture } = require('../policy.cjs');
const { roomName, hosts } = require('./policy.cjs');
const { errors,lifecycle } = require('./status.cjs');
const {bindNotifications} = require('./notify/native.cjs');
const shareHost = require('./share-host.cjs');
const login = require('./login.cjs');

// The renderer sees only bundled resources and a relative BOSH endpoint.
// Keep the bridge grant in this closure, never in location, IPC or web storage.
const local = 'https://sdk.invalid';
const entry = local+'/sdk/index.html';
const files = new Set(['/assets/icons/EverMeet.svg','/ui-dist/common.css','/ui-dist/meeting.js','/style.css','/sdk/index.html','/sdk/call.css','/sdk/call.js',
    '/sdk/share.js','/sdk/watch.js','/sdk/member-stream.js','/sdk/share.css','/quality.js','/share-audio.js','/sdk/notify/notices.css','/sdk/notify/notices.js',
    '/sdk/vendor/dist/umd/lib-jitsi-meet.min.js']);
const types = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'};

let serial = 0;
function open(panel,target,sites,done,fixture,observe=fixture?.observe) {
    // The incumbent owns all media until the server admits a replacement.
    // There is no role assumption based on the return from the IdP.
    let active, pending, switching = false, ended = false, deadline;
    let totals;
    let host = target.mode==='host', retrying = false;
    function recover(call) {
        if (ended || switching || active!==call || pending || !sites.has(target.origin)) return;
        retrying = true;
        pending = start({...target,mode:host?'host':'guest',devices:{}},true);
    }
    function stop(message,code) {
        if (ended) return;
        ended = true;
        clearTimeout(deadline);
        pending?.close(message);
        active?.close(message,code);
        done(message,code);
    }
    function start(next,staged) {
        const call = connect(panel,next,sites,(message,code)=>{
            if (ended) return;
            if (call === active) {
                if (!switching) return stop(message,code);
                clearTimeout(deadline);
                active = pending;
                pending = undefined;
                switching = false;
                host = active.host;
                retrying = false;
                active.activate();
            } else if (pending === call) {
                pending = undefined;
                if (switching) return stop(message,code);
                if (retrying) {
                    retrying = false;
                    if (['DENIED','ENDED','EXPIRED','AUTH','BOSH_DENIED','LOBBY','PASSWORD','FULL','KICKED','LOGIN_DENIED','FOCUS_AUTH'].includes(code)) {
                        return stop(message,code);
                    }
                    active.send('retryFailed',code);
                } else active.send('result',code);
            }
        },fixture,observe,staged,{
            save(value){ if(call===active)totals=value; },
            previous:()=>totals,
            recover() { recover(call); },
            begin(devices) {
                if (ended || call !== active || pending || !sites.has(target.origin)) return;
                pending = start({...target,mode:'host',devices},true);
            },
            leaving() {
                if (active !== call) return;
                if (switching) stop('你已离开会议');
                else pending?.close();
            },
            withdraw() {
                // Once our new presence is sent, the old roster can see our own
                // moderator. It must not cancel its own handover.
                if (call === active && !retrying && !switching && !pending?.admitting) pending?.close();
            },
            admitted() {
                if (pending !== call || ended || switching) return;
                switching = true;
                deadline = setTimeout(()=>active.close(),1200);
                active.send('retire');
            }
        });
        return call;
    }
    active = start(target,false);
    function forget() {
        if (switching || (target.mode === 'host' && !active.ready)) stop('已取消登录');
        else pending?.close();
    }
    return {close:stop, forget, resume:()=>active.resume(), origin:target.origin,
        get contents() { return active.contents; }};
}

function connect(panel,target,sites,done,fixture,observe,staged,handoff) {
    const abort = new AbortController();
    const { signal } = abort;
    const name = roomName(target);
    const pipe = transport(target,name,signal,fixture?.post);
    const sessionNumber = ++serial;
    let ending = 'WINDOW', closing=false;
    let attempt=0;
    const sink = observe;
    const {literal,detail,consoleEntry}=require('../diagnostics/messages.cjs');
    observe = event=>{
        const {stage,code} = event;
        const group = ['guest','binding','bridge'].includes(stage) ? 'guest' :
            stage==='helper'?'helper':['portal','sound'].includes(stage) ? 'capture' :
            ['renderer','console'].includes(stage) ? stage :
            ['ice','conference','rtc','engine','xmpp','publish'].includes(stage) ? 'sdk' : 'main';
        sink?.({...event,component:group,session:sessionNumber,
            role:group==='guest'?'share':target.mode==='host'?'host':'visitor',
            end:code==='END'?ending:undefined});
    };
    function log(stage,code,frame,message,number,level) {
        if (signal.aborted) return;
        if (stage==='share'&&['COMBINED','AUDIO_ONLY','SCREEN_ONLY'].includes(code))attempt++;
        const related=['guest','binding','bridge','publish','portal','sound','helper','rtc','share'].includes(stage);
        try { observe({stage,code,frame,message:detail(stage,message)||literal(message),level,attempt:related?(number??attempt):0}); } catch { /* diagnostics cannot own the call */ }
    }
    const status = lifecycle(observe);
    let stage, leaving=false, recovering=false;
    const step = next => {
        stage = next;
        status.step(next,fail);
    };
    let unbind, view, reference = null, ready = false, initialized = false;
    const current = () => !signal.aborted && !panel.isDestroyed() && sites.has(target.origin);
    const size = () => {
        const [width,height] = panel.getContentSize();
        view.setBounds({x:0,y:0,width,height});
        view.webContents.send('sdk-full',panel.isFullScreen());
    };
    function send(action,code) {
        if (current() && view && !view.webContents.isDestroyed()) view.webContents.send('sdk-handoff',action,code);
    }
    function attach() {
        panel.contentView.addChildView(view);
        panel.on('resize',size);
        panel.on('enter-full-screen',size);
        panel.on('leave-full-screen',size);
        size();
    }
    function close(message,code) {
        if (signal.aborted || closing) return;
        closing = true;
        unbind?.();
        if (code) ending=code;
        else if (message==='已取消登录') ending='CANCELLED';
        else if (message==='已取消入会') ending='CANCELLED';
        else if (message==='已撤销站点信任') ending='REVOKED';
        status.end(code);
        abort.abort();
        panel.off('resize',size);
        panel.off('enter-full-screen',size);
        panel.off('leave-full-screen',size);
        if (view) {
            if (!panel.isDestroyed() && !staged) panel.contentView.removeChildView(view);
            const wc = view.webContents;
            if (!wc.isDestroyed()) {
                const session = wc.session;
                session.protocol.unhandle('https');
                session.webRequest.onBeforeRequest(null);
                wc.close({waitForBeforeUnload:false});
                session.closeAllConnections().catch(()=>{});
                session.clearStorageData().catch(()=>{});
            }
        }
        done(message,code);
    }
    function fail(code) {
        if (typeof code !== 'string' || !Object.hasOwn(errors,code)) code = 'CONNECT';
        close(errors[code],code);
    }
    const failed = () => fail(ready ? 'LOST' : 'SDK');
    async function start() {
        if (!current()) return failed();
        step('config');
        let config;
        try {
            config = fixture ? fixture.config : await request(new URL('/config.js',target.origin),AbortSignal.any([signal,AbortSignal.timeout(15000)]));
        } catch { return fail('CONFIG'); }
        if (!config?.trim() || /^\s*</.test(config)) return fail('CONFIG');
        const domains = hosts(config,new URL(target.origin).hostname);
        if (!current()) return;
        if (target.mode === 'host') {
            try {
                step('login');
                const token = await login(panel,target,signal,fixture?.login,()=>step('callback'));
                if (!current()) return;
                reference = pipe.authorize(token,domains);
            } catch (err) {
                if (err.message === 'CANCEL') return close('已取消登录');
                return fail(['LOGIN_DENIED','CALLBACK','EXPIRED'].includes(err.message) ? err.message : 'LOGIN');
            }
        }
        if (!current()) return;
        step('sdk');
        view = new WebContentsView({webPreferences:{ partition:'sdk-'+randomUUID(), sandbox:true,
            devTools:false, contextIsolation:true,nodeIntegration:false,webSecurity:true,autoplayPolicy:'no-user-gesture-required',backgroundThrottling:false,
            preload:path.join(__dirname,'preload.cjs') }});
        const wc = view.webContents, session = wc.session;
        require('../diagnostics/main.cjs').bindSDK(panel,wc);
        wc.on('console-message',event=>{
            event.preventDefault();
            if (!trusted(event.frame)) return;
            const {frame,message,level}=consoleEntry(event);
            log(frame?.startsWith('vendor:')?'engine':'console','LOG',frame,message,0,level);
        });
        wc.ipc.on('sdk-trace',(e,stage,code,message,level,frame)=>{
            if (trusted(e.senderFrame) && typeof code==='string'
                && ['engine','xmpp','ice','conference','recovery','share','binding','bridge','publish','guest','rtc','renderer','sound'].includes(stage)
                && /^([A-Z_]{2,26})$/.test(code)) log(stage,code,typeof frame==='string'?frame:null,message,undefined,level);
        });
        let offline=false, signalTimer;
        signal.addEventListener('abort',()=>clearTimeout(signalTimer),{once:true});
        const requested = new Set();
        const trusted = frame => current() && !wc.isDestroyed() && frame === wc.mainFrame && frame.url === entry;
        // Chromium checks for media permission to enumerate device labels.
        // A capture still requires a one-use request of the matching kind.
        session.setPermissionCheckHandler((sender,p,origin)=>sender === wc && p === 'media'
            && ready && !staged && !offline && trusted(wc.mainFrame) && [local,local+'/'].includes(origin));
        session.setPermissionRequestHandler((sender,permission,accept,details) => {
            const allowed = sender === wc && trusted(wc.mainFrame) && ready && !staged && !offline && canCapture(false,permission,details)
                && [local,local+'/'].includes(details.securityOrigin)
                && details.mediaTypes.length === 1 && requested.delete(details.mediaTypes[0]);
            accept(allowed);
        });
        session.setDevicePermissionHandler(()=>false);
        session.on('will-download',event=>event.preventDefault());
        wc.on('will-navigate',event=>event.preventDefault());
        wc.on('did-start-navigation',event=>{
            if (initialized && event.isMainFrame && !event.isSameDocument) failed();
        });
        wc.setWindowOpenHandler(()=>({action:'deny'}));
        wc.on('render-process-gone',()=>{ log('renderer','CRASH'); failed(); });
        wc.on('unresponsive',()=>log('renderer','HUNG'));
        wc.once('destroyed',failed);

        const share = shareHost.install({wc,panel,local,target,name,domains,trusted,fixture,signal,log,
            enabled:()=>ready && !staged && current(),canPreview:()=>!offline&&!leaving&&!recovering});
        const closeMembers=require('./member-window.cjs').install({wc,panel,signal,origin:local,
            allowed:()=>ready&&!staged&&!leaving&&!recovering&&!offline&&trusted(wc.mainFrame)});
        panel.on('minimize',visibility);
        panel.on('restore',visibility);
        function visibility() {
            if (current() && !wc.isDestroyed()) wc.send('sdk-hidden',panel.isMinimized() || !view.getVisible());
        }
        signal.addEventListener('abort',()=>{
            panel.off('minimize',visibility);
            panel.off('restore',visibility);
        },{once:true});
        session.webRequest.onBeforeRequest((details,cb) => {
            const url = new URL(details.url);
            if (url.origin === local && (url.pathname === '/http-bind' || url.pathname.startsWith('/share-bind/'))) {
                return cb({cancel:!initialized || details.webContentsId !== wc.id || !trusted(details.frame)
                    || details.method !== 'POST' || Boolean(url.username || url.password)});
            }
            const bridge = url.protocol === 'wss:' && url.host === new URL(target.origin).host
                && url.pathname.startsWith('/colibri-ws/') && !url.username && !url.password;
            cb({cancel:!current() || !(url.origin === local || bridge || url.protocol === 'blob:')});
        });
        session.protocol.handle('https',async req => {
            try {
                const u = new URL(req.url);
                if (current() && u.origin === local) {
                    if (u.pathname.startsWith('/share-bind/') && req.method === 'POST') return share.post(req);
                    if (u.pathname === '/sdk/helpers.js' && req.method === 'GET') {
                        return new Response(shareHost.library,{headers:{'Content-Type':'text/javascript'}});
                    }
                    if (u.pathname === '/http-bind' && req.method === 'POST') {
                        try {
                            const body = Buffer.from(await req.arrayBuffer());
                            if (stage === 'connect' && body.includes('<auth ')) step('xmpp');
                            if (stage === 'room' && body.includes('<presence ') && body.includes('http://jabber.org/protocol/muc')) step('join');
                            const response=await pipe.post(body,u.search);
                            clearTimeout(signalTimer);
                            signalTimer=undefined;
                            return response;
                        } catch (err) {
                            const code = ['BOSH_HTTP','BOSH_DENIED','BOSH_RESPONSE','BOSH_REQUEST','FOCUS_SCOPE'].includes(err.message)
                                ? err.message : ready ? 'LOST' : 'CONNECT';
                            if (!current() || leaving || recovering) {
                                log('bosh','STALE');
                                return new Response(null,{status:410});
                            }
                            // A retryable transport failure belongs to Strophe.
                            // Never let a queued error destroy an admitted view.
                            if (ready && ['BOSH_HTTP','LOST'].includes(code)) {
                                observe?.({stage:'bosh',code:'TRANSIENT'});
                                // Suppress an isolated retransmit. Never resend a BOSH body ourselves.
                                if (!staged) signalTimer??=setTimeout(()=>{
                                    signalTimer=undefined;
                                    if (!leaving && !recovering) send('signalLost');
                                },1500);
                                return new Response(null,{status:503});
                            }
                            log('bosh',code);
                            setImmediate(()=>{ if (current() && !leaving && !recovering) fail(code); });
                            return new Response(null,{status:403});
                        }
                    }
                    if (!u.search && req.method === 'GET' && (files.has(u.pathname) || /^\/assets\/jitsi\/[a-z-]+\.svg$/.test(u.pathname))) {
                        const base = u.pathname === '/assets/icons/EverMeet.svg' ? '../..' : '..';
                        return new Response(await fs.readFile(path.join(__dirname,base,u.pathname)),{
                            headers:{'Content-Type':types[path.extname(u.pathname)]+'; charset=utf-8',
                                'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}
                        });
                    }
                }
            } catch { /* No server body or credential-bearing URL in errors. */ }
            return new Response(null,{status:403});
        });
        require('../preferences.cjs').install(wc,frame=>trusted(frame) && !staged && ready);
        wc.ipc.handle('sdk-device',(event,kind,enable)=>{
            if (!trusted(event.senderFrame) || staged || offline || !ready || !['audio','video'].includes(kind)) return false;
            if (enable === true) requested.add(kind);
            else requested.delete(kind);
            return true;
        });
        wc.ipc.handle('sdk-invite',async event=>{
            if(!trusted(event.senderFrame)||!ready||staged||leaving||!view.getVisible()||!wc.isFocused())return false;
            await clipboard.writeText(target.origin+'/'+encodeURIComponent(name));
            return true;
        });
        wc.ipc.on('sdk-checkpoint',(event,value)=>{
            if(trusted(event.senderFrame)&&ready&&!staged&&Array.isArray(value)&&value.length===5
                &&value.every(n=>Number.isFinite(n)&&n>=-1&&n<=Number.MAX_SAFE_INTEGER))handoff.save(value);
        });
        wc.ipc.handle('sdk-start',event => {
            if (!trusted(event.senderFrame) || initialized) return;
            initialized = true;
            return { hosts:domains, reference, staged, name, nickname:target.name, devices:target.devices,
                origin:target.origin, simulation:Boolean(fixture) };
        });
        wc.ipc.on('sdk-attempt',(event,devices)=>{
            if (!trusted(event.senderFrame) || staged || offline || !view.getVisible()
                || !(ready || stage === 'wait')) return;
            const selected = {};
            for (const key of ['audioinput','videoinput','audiooutput']) {
                if (typeof devices?.[key] === 'string' && devices[key].length <= 512) selected[key] = devices[key];
            }
            handoff.begin(selected);
        });
        wc.ipc.on('sdk-state',(event,value)=>{
            if (!trusted(event.senderFrame)) return;
            if (['NETWORK','leaving','retired','retiringTransport'].includes(value)){
                offline=true;
                requested.clear();
                share.closePreview();
                closeMembers(value!=='NETWORK');
            } else if(value==='RESTORED' && !leaving && !recovering)offline=false;
            if (value==='leaving' || value==='retired') {
                leaving=true;
                ending=value==='retired'?'SWITCHED':'USER_EXIT';
            }
            if (ready && !staged && value==='manualRetry') {
                if (!recovering || leaving) return;
                return handoff.recover();
            }
            if (ready && value==='retiringTransport') {
                if (leaving || recovering) return;
                ending='RETIRED';
                recovering = true;
                handoff.withdraw();
                reference = null;
                pipe.retire();
                return;
            }
            if (ready && ['MIC_ON','MIC_OFF','CAM_ON','CAM_OFF','DEVICE','PERMISSION','NETWORK','RESTORED'].includes(value)) {
                if (value === 'NETWORK') share.stop('连接中断，共享已停止。');
                status.media(value);
            } else if (!ready && ['connect','room','wait'].includes(value)) {
                if (value === 'wait' && staged) return fail('LOBBY');
                if (value === 'wait' && reference) return fail('FOCUS_AUTH');
                step(value);
                if (value === 'wait') panel.webContents.send('sdk',{waiting:true});
            } else if (value === 'joined' && !ready) {
                ready = true;
                step('joined');
                if (staged) handoff.admitted();
                else panel.webContents.send('sdk-joined');
            } else if (value === 'leaving') {
                handoff.leaving();
            } else if (value === 'withdraw') {
                handoff.withdraw();
            } else if (value === 'diagnostics' && !staged && ready && view.getVisible()) {
                view.setVisible(false);
                visibility();
                panel.webContents.focus();
                panel.webContents.send('show-diagnostics');
            } else if (value === 'left') {
                if (!leaving) ending='USER_EXIT';
                close('你已离开会议');
            }
            else if (value === 'cancel') { ending='CANCELLED'; close('已取消入会'); }
            else if (typeof value === 'string' && Object.hasOwn(errors,value)) fail(value);
            else if (value === 'fullscreen' && !staged) panel.setFullScreen(!panel.isFullScreen());
        });
        if (!staged) attach();
        else wc.setAudioMuted(true);
        unbind = bindNotifications(panel,view,trusted,fixture?.Native);
        await wc.loadURL(entry);
        if (current() && !staged) { size(); wc.focus(); }
    }
    Promise.resolve().then(start).catch(failed);
    function resume() {
        if (ready && current() && !view.getVisible()) {
            view.setVisible(true);
            view.webContents.send('sdk-hidden',panel.isMinimized());
            view.webContents.focus();
        }
    }
    function activate() {
        if (!current() || !staged || !ready) return failed();
        staged = false;
        attach();
        view.webContents.setAudioMuted(false);
        send('activate',handoff.previous());
        view.webContents.focus();
        panel.webContents.send('sdk-joined');
    }
    return {close,resume,send,activate,get host(){return target.mode==='host';},get ready(){return ready;},get admitting(){return stage === 'join' || ready;},get contents() { return view?.webContents; }};
}

module.exports = { open, transport };
