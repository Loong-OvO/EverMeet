const { BrowserWindow, dialog } = require('electron');
const { withLogin } = require('./auth-session.cjs');
const { authorization } = require('./policy.cjs');

module.exports = function login(parent,target,signal,fixture,onCallback) {
    return withLogin(target.origin,signal,(auth,attempt)=>show(parent,target,attempt,fixture,onCallback,auth));
};

function show(parent,target,signal,fixture,onCallback,auth) {
    const gate = authorization(target);
    const win = new BrowserWindow({
        parent, modal:true, show:false, width:520, height:680, title:'主持人登录',
        webPreferences:{ session:auth, v8CacheOptions:'none', sandbox:true, contextIsolation:true,
            nodeIntegration:false, webSecurity:true, devTools:false, disableDialogs:true }
    });
    win.removeMenu();
    const wc = win.webContents, session = wc.session;
    wc.on('login',(event,_details,_info,callback)=>{ event.preventDefault(); callback(); });
    wc.setWindowOpenHandler(() => ({ action:'deny' }));
    wc.on('will-frame-navigate',event=>{
        if (!event.isMainFrame || !event.url.startsWith('https://')) event.preventDefault();
    });
    wc.on('console-message',event=>event.preventDefault());
    wc.on('page-title-updated',e => e.preventDefault());
    return new Promise((resolve,reject) => {
        let settled = false, failure = 'LOGIN';
        const timer = setTimeout(fail,180000);
        function finish(token,cancelled) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal.removeEventListener('abort',cancel);
            if (!win.isDestroyed()) win.destroy();
            if (token) resolve(token);
            else reject(Error(cancelled ? 'CANCEL' : failure));
        }
        function cancel() { finish(null,true); }
        function fail() { finish(); }
        wc.on('before-input-event',(event,key) => {
            if (key.key === 'Escape') { event.preventDefault(); cancel(); }
        });
        win.on('closed',cancel);
        wc.on('render-process-gone',fail);
        wc.on('did-fail-load',(_e,code,_detail,_url,main) => { if (main && code !== -3) fail(); });
        signal.addEventListener('abort',cancel,{once:true});
        if (signal.aborted) return cancel();

        function before(details,done) {
            if (settled || details.webContentsId !== wc.id) return done({cancel:true});
            const main = details.resourceType === 'mainFrame';
            let allow = false;
            try {
                const url = new URL(details.url);
                if (main && gate.phase === 'login' && url.origin === target.origin && url.pathname === '/jitsi-openid/callback') {
                    failure = 'CALLBACK';
                    onCallback();
                }
                allow = main ? gate.allow(details.url) : gate.phase === 'login'
                        && ['https:','data:','blob:'].includes(url.protocol)
                        && !url.searchParams.has('jwt') && !url.username && !url.password
                        && details.resourceType !== 'subFrame'
                        && !(url.origin === target.origin && url.pathname.startsWith('/jitsi-openid/'));
                if (main && gate.phase === 'denied') failure = 'LOGIN_DENIED';
            } catch { /* deny */ }
            done({cancel:!allow});
            if (main && !allow) fail();
        }
        function headers(details,done) {
            if (settled || details.webContentsId !== wc.id) return done({cancel:true});
            const responseHeaders = {...details.responseHeaders};
            for (const key of Object.keys(responseHeaders)) {
                if (['cache-control','referrer-policy'].includes(key.toLowerCase())) delete responseHeaders[key];
            }
            responseHeaders['Cache-Control'] = ['no-store'];
            responseHeaders['Referrer-Policy'] = ['no-referrer'];
            const key = Object.keys(responseHeaders).find(k=>k.toLowerCase()==='content-security-policy') || 'Content-Security-Policy';
            responseHeaders[key] = [...(responseHeaders[key] || []),"worker-src 'none'; frame-src 'none'; object-src 'none'"];
            if (details.resourceType !== 'mainFrame') return done({responseHeaders});
            try {
                const location = Object.entries(details.responseHeaders || {}).find(([key]) => key.toLowerCase() === 'location')?.[1];
                if (gate.phase === 'start' || gate.phase === 'callback') {
                    if (details.statusCode !== 302 || location?.length !== 1) throw Error();
                    if (gate.phase === 'start' && details.url === gate.start) {
                        const origin = gate.begin(location[0]);
                        if (!fixture && dialog.showMessageBoxSync(parent,{
                            message:'打开登录服务？',detail:origin+'\n仅在你信任此登录服务时继续。',
                            buttons:['取消','继续'],defaultId:0,cancelId:0
                        }) !== 1) {
                            done({cancel:true});
                            return cancel();
                        }
                        if (settled) return done({cancel:true});
                        win.setTitle('主持人登录  '+origin);
                        win.show();
                    } else {
                        const token = gate.finish(details.url,location[0]);
                        done({cancel:true});
                        return finish(token);
                    }
                } else if (details.statusCode >= 400) throw Error();
                done({responseHeaders});
            } catch (err) {
                if (err.message === 'EXPIRED') failure = 'EXPIRED';
                done({cancel:true});
                fail();
            }
        }
        session.webRequest.onBeforeRequest(before);
        session.webRequest.onHeadersReceived(headers);
        if (fixture) fixture({win,headers});
        wc.loadURL(gate.start).catch(fail);
    });
};
