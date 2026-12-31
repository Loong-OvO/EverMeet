const { WebContentsView } = require('electron');
const { randomUUID } = require('node:crypto');
const https = require('node:https');
const path = require('node:path');
const fs = require('node:fs/promises');
const { canCapture } = require('../policy.cjs');
const { roomName, hosts } = require('./policy.cjs');
const login = require('./login.cjs');

// The renderer sees only bundled resources and a relative BOSH endpoint.
// Keep the bridge grant in this closure, never in location, IPC or web storage.
const local = 'https://sdk.invalid';
const entry = local+'/sdk/index.html';
const files = new Set(['/style.css','/sdk/index.html','/sdk/call.css','/sdk/call.js',
    '/sdk/vendor/dist/umd/lib-jitsi-meet.min.js']);
const types = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'};

function request(url,signal,body) {
    return new Promise((resolve,reject) => {
        const fail = () => reject(Error('Meeting transport unavailable'));
        const req = https.request(url,{
            signal,method:body ? 'POST' : 'GET',
            headers:body ? {'Content-Type':'text/xml; charset=utf-8','Content-Length':body.length} : {}
        },response => {
            if (response.statusCode !== 200) {
                response.destroy();
                return fail();
            }
            const chunks = [];
            let length = 0;
            response.on('data',chunk => {
                length += chunk.length;
                if (length > 2*1024*1024) response.destroy();
                else chunks.push(chunk);
            });
            response.once('error',fail);
            response.once('close',() => { if (!response.complete) fail(); });
            response.once('end',() => resolve(Buffer.concat(chunks).toString()));
        });
        req.once('error',fail);
        req.setTimeout(body ? 90000 : 12000,()=>req.destroy());
        req.end(body);
    });
}

function transport(target,name,signal,send=request) {
    const endpoint = new URL('/http-bind',target.origin);
    endpoint.searchParams.set('room',name.toLowerCase());
    signal.addEventListener('abort',()=>endpoint.searchParams.delete('token'),{once:true});
    return {
        authorize(token) { endpoint.searchParams.set('token',token); },
        async post(body) {
            if (signal.aborted || !body.length || body.length > 2*1024*1024) throw Error('Invalid request');
            const xml = await send(endpoint,signal,body);
            if (!/^\s*(?:<\?xml[^>]*>\s*)?<body[\s>]/i.test(xml)) throw Error('Invalid response');
            return new Response(xml,{headers:{'Content-Type':'text/xml'}});
        }
    };
}

function open(panel,target,sites,done,fixture) {
    const abort = new AbortController();
    const { signal } = abort;
    const name = roomName(target);
    const pipe = transport(target,name,signal,fixture?.post);
    let view, deadline, ready = false;
    const current = () => !signal.aborted && !panel.isDestroyed() && sites.has(target.origin);
    const size = () => {
        const [width,height] = panel.getContentSize();
        view.setBounds({x:0,y:40,width,height:Math.max(0,height-40)});
    };
    function close(message) {
        if (signal.aborted) return;
        abort.abort();
        clearTimeout(deadline);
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
        done(message);
    }
    const failed = () => close('无法连接会议，请检查站点、网络或登录权限后重试。');
    async function start() {
        if (!current()) return failed();
        const config = fixture ? fixture.config : await request(new URL('/config.js',target.origin),AbortSignal.any([signal,AbortSignal.timeout(15000)]));
        const domains = hosts(config,new URL(target.origin).hostname);
        if (!current()) return;
        if (target.mode === 'host') {
            try {
                const token = await login(panel,target,signal,fixture?.login);
                if (!current()) return;
                pipe.authorize(token);
                delete domains.anonymousdomain;
            } catch (err) { return close(err.message === '已取消登录' ? err.message : '登录失败，请检查认证服务是否支持独立登录窗口。'); }
        }
        if (!current()) return;
        view = new WebContentsView({webPreferences:{ partition:'sdk-'+randomUUID(), sandbox:true,
            devTools:false, contextIsolation:true,nodeIntegration:false,webSecurity:true,autoplayPolicy:'no-user-gesture-required',backgroundThrottling:false,
            preload:path.join(__dirname,'preload.cjs') }});
        const wc = view.webContents, session = wc.session;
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
            if (ready && event.isMainFrame && !event.isSameDocument) failed();
        });
        wc.setWindowOpenHandler(()=>({action:'deny'}));
        wc.on('render-process-gone',failed);
        wc.on('unresponsive',failed);
        wc.once('destroyed',failed);
        session.webRequest.onBeforeRequest((details,cb) => {
            const url = new URL(details.url);
            const bridge = url.protocol === 'wss:' && url.host === new URL(target.origin).host
                && url.pathname.startsWith('/colibri-ws/') && !url.username && !url.password;
            cb({cancel:!current() || !(url.origin === local || bridge || url.protocol === 'blob:')});
        });
        session.protocol.handle('https',async req => {
            try {
                const u = new URL(req.url);
                if (current() && u.origin === local && !u.search) {
                    if (u.pathname === '/http-bind' && req.method === 'POST') {
                        return await pipe.post(Buffer.from(await req.arrayBuffer()));
                    }
                    if (req.method === 'GET' && (files.has(u.pathname) || /^\/assets\/jitsi\/[a-z-]+\.svg$/.test(u.pathname))) {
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
            if (!trusted(event.senderFrame)) return;
            return { hosts:domains, name, nickname:target.name, devices:target.devices,
                origin:target.origin, simulation:Boolean(fixture) };
        });
        wc.ipc.on('sdk-state',(event,value)=>{
            if (!trusted(event.senderFrame)) return;
            if (value === 'joined') {
                ready = true;
                clearTimeout(deadline);
                panel.webContents.send('sdk-joined');
            } else if (value === 'left') close('你已离开会议');
            else if (value === 'failed') failed();
            else if (value === 'fullscreen') panel.setFullScreen(!panel.isFullScreen());
        });
        panel.contentView.addChildView(view);
        panel.on('resize',size);
        size();
        deadline = setTimeout(failed,45000);
        await wc.loadURL(entry);
        if (current()) wc.focus();
    }
    start().catch(failed);
    return {close,get contents() { return view?.webContents; }};
}

module.exports = { open, transport };
