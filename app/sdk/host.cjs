const { WebContentsView } = require('electron');
const { randomUUID } = require('node:crypto');
const { request, transport } = require('./transport.cjs');
const path = require('node:path');
const fs = require('node:fs/promises');
const { canCapture } = require('../policy.cjs');
const { roomName, hosts } = require('./policy.cjs');
const { errors,lifecycle } = require('./status.cjs');
const {bindNotifications} = require('./notify/native.cjs');
const login = require('./login.cjs');

// The renderer sees only bundled resources and a relative BOSH endpoint.
// Keep the bridge grant in this closure, never in location, IPC or web storage.
const local = 'https://sdk.invalid';
const entry = local+'/sdk/index.html';
const files = new Set(['/style.css','/sdk/index.html','/sdk/call.css','/sdk/call.js',
    '/sdk/notify/notices.css','/sdk/notify/notices.js',
    '/sdk/vendor/dist/umd/lib-jitsi-meet.min.js']);
const types = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'};

function open(panel,target,sites,done,fixture,observe=fixture?.observe) {
    const abort = new AbortController();
    const { signal } = abort;
    const name = roomName(target);
    const pipe = transport(target,name,signal,fixture?.post);
    const status = lifecycle(observe);
    let stage;
    const step = next => {
        stage = next;
        status.step(next,fail);
    };
    let unbind, view, reference = null, ready = false, initialized = false;
    const current = () => !signal.aborted && !panel.isDestroyed() && sites.has(target.origin);
    const size = () => {
        const [width,height] = panel.getContentSize();
        view.setBounds({x:0,y:40,width,height:Math.max(0,height-40)});
    };
    function close(message,code) {
        if (signal.aborted) return;
        unbind?.();
        abort.abort();
        status.end(code);
        panel.off('resize',size);
        if (view) {
            if (!panel.isDestroyed()) panel.contentView.removeChildView(view);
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
        wc.on('console-message',event=>event.preventDefault());
        const requested = new Set();
        const trusted = frame => current() && !wc.isDestroyed() && frame === wc.mainFrame && frame.url === entry;
        // Chromium checks for media permission to enumerate device labels.
        // A capture still requires a one-use request of the matching kind.
        session.setPermissionCheckHandler((sender,p,origin)=>sender === wc && p === 'media'
            && ready && trusted(wc.mainFrame) && [local,local+'/'].includes(origin));
        session.setPermissionRequestHandler((sender,permission,accept,details) => {
            const allowed = sender === wc && trusted(wc.mainFrame) && ready && canCapture(false,permission,details)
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
        wc.on('render-process-gone',failed);
        wc.on('unresponsive',failed);
        wc.once('destroyed',failed);
        session.webRequest.onBeforeRequest((details,cb) => {
            const url = new URL(details.url);
            if (url.origin === local && url.pathname === '/http-bind') {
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
                    if (u.pathname === '/http-bind' && req.method === 'POST') {
                        try {
                            const body = Buffer.from(await req.arrayBuffer());
                            if (stage === 'connect' && body.includes('<auth ')) step('xmpp');
                            if (stage === 'room' && body.includes('<presence ') && body.includes('http://jabber.org/protocol/muc')) step('join');
                            return await pipe.post(body,u.search);
                        } catch (err) {
                            const code = ['BOSH_HTTP','BOSH_DENIED','BOSH_RESPONSE','BOSH_REQUEST','FOCUS_SCOPE'].includes(err.message)
                                ? err.message : ready ? 'LOST' : 'CONNECT';
                            setImmediate(()=>fail(code));
                            return new Response(null,{status:403});
                        }
                    }
                    if (!u.search && req.method === 'GET' && (files.has(u.pathname) || /^\/assets\/jitsi\/[a-z-]+\.svg$/.test(u.pathname))) {
                        return new Response(await fs.readFile(path.join(__dirname,'..',u.pathname)),{
                            headers:{'Content-Type':types[path.extname(u.pathname)]+'; charset=utf-8',
                                'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}
                        });
                    }
                }
            } catch { /* No server body or credential-bearing URL in errors. */ }
            return new Response(null,{status:403});
        });
        wc.ipc.handle('sdk-device',(event,kind,enable)=>{
            if (!trusted(event.senderFrame) || !ready || !['audio','video'].includes(kind)) return false;
            if (enable === true) requested.add(kind);
            else requested.delete(kind);
            return true;
        });
        wc.ipc.handle('sdk-start',event => {
            if (!trusted(event.senderFrame) || initialized) return;
            initialized = true;
            return { hosts:domains, reference, name, nickname:target.name, devices:target.devices,
                origin:target.origin, simulation:Boolean(fixture) };
        });
        wc.ipc.on('sdk-state',(event,value)=>{
            if (!trusted(event.senderFrame)) return;
            if (ready && ['MIC_ON','MIC_OFF','CAM_ON','CAM_OFF','DEVICE','PERMISSION','NETWORK','RESTORED'].includes(value)) {
                status.media(value);
            } else if (!ready && ['connect','room','wait'].includes(value)) {
                if (value === 'wait' && reference) return fail('FOCUS_AUTH');
                step(value);
                if (value === 'wait') panel.webContents.send('sdk',{waiting:true});
            } else if (value === 'joined' && !ready) {
                ready = true;
                step('joined');
                panel.webContents.send('sdk-joined');
            } else if (value === 'diagnostics' && ready && view.getVisible()) {
                view.setVisible(false);
                panel.webContents.focus();
                panel.webContents.send('show-diagnostics');
            } else if (value === 'left') close('你已离开会议');
            else if (value === 'cancel') close('已取消入会');
            else if (typeof value === 'string' && Object.hasOwn(errors,value)) fail(value);
            else if (value === 'fullscreen') panel.setFullScreen(!panel.isFullScreen());
        });
        panel.contentView.addChildView(view);
        unbind = bindNotifications(panel,view,trusted,fixture?.Native);
        panel.on('resize',size);
        size();
        await wc.loadURL(entry);
        if (current()) wc.focus();
    }
    Promise.resolve().then(start).catch(failed);
    function resume() {
        if (ready && current() && !view.getVisible()) {
            view.setVisible(true);
            view.webContents.focus();
        }
    }
    return {close,resume,get contents() { return view?.webContents; }};
}

module.exports = { open, transport };
