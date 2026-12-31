// Fake IdP and bridge. No account or usable grant. Exercise Electron navigation,
// including cancellation of the 302 before a meeting document could load.
const assert = require('node:assert/strict');
const service = 'https://meet.invalid';
const callback = service + '/jitsi-openid/callback';
const challengeBase = 'https://login.invalid/start?response_type=code&client_id=demo&state=sample&redirect_uri='+encodeURIComponent(callback);
const encode = obj=>Buffer.from(JSON.stringify(obj)).toString('base64url');
let active, issued, visits = 0;
function fixture({win,headers}) {
    const state = require('node:crypto').randomUUID();
    const challenge = challengeBase.replace('state=sample','state='+state);
    issued = undefined;
    active = win;
    const session = win.webContents.session;
    session.protocol.handle('https',async request=>{
        const url = new URL(request.url);
        // Electron's custom protocol emits onBeforeRequest but skips the native
        // HTTP onHeadersReceived hook. Route just those synthetic headers.
        function redirect(location) {
            let cancelled = false;
            headers({resourceType:'mainFrame',statusCode:302,url:url.href,webContentsId:win.webContents.id,
                responseHeaders:{location:[location]}},result=>{ cancelled = result.cancel; });
            return cancelled ? new Response(null,{status:403}) : Response.redirect(location,302);
        }
        if (url.pathname === '/jitsi-openid/authenticate') return redirect(challenge);
        if (url.origin === 'https://login.invalid') return new Response(`<!doctype html><html lang="zh-CN">
        <meta charset="utf-8"><style>body{font:16px system-ui;color:#fff;background:#141414;padding:40px 20px}
        main{max-width:340px;margin:0 auto}small{background:#292929;border-radius:5px;padding:4px 8px}
        a{display:block;padding:12px;margin:18px 0;background:#246fe5;color:white;text-decoration:none;border-radius:6px;text-align:center}</style>
        <main><small>离线模拟</small><h2>登录服务</h2><p>此窗口没有麦克风、摄像头或屏幕权限。</p>
        <a id="ok" href="${callback}?state=${state}&code=demo">确认登录</a>
        <a id="expired" href="${callback}?state=${state}&code=expired">模拟过期</a>
        <a id="denied" href="${callback}?state=${state}&error=access_denied">模拟拒绝</a>
        <a id="invalid" href="${callback}?state=different&code=demo">模拟无效回调</a></main></html>`,
        {headers:{'Content-Type':'text/html; charset=utf-8'}});
        if (url.origin+url.pathname === callback) {
            const token = encode({alg:'HS256'})+'.'+encode({iss:'jitsi',aud:'jitsi',room:'Study',exp:url.searchParams.get("code")==="expired" ? 1 : Math.ceil(Date.now()/1000)+100})+'.fixture';
            issued = token;
            return redirect(service+'/Study?jwt='+token+'#config.prejoinConfig.enabled=false');
        }
        if (url.pathname === '/Study') visits++;
        return new Response(null,{status:403});
    });
    win.once('closed',()=>{session.protocol.unhandle('https');active=null;});
}
async function verify({click,wait,key,shot,host,view,js,connected,scenario,diagnostics}) {
    await click('host');
    for (const action of ['cancel','invalid','denied','expired','auth','focus','ok']) {
        scenario.blocked = action === 'focus';
        scenario.authRejected = action === 'auth';
        await click('joinNow');
        await wait(()=>active && active.isVisible() && !active.webContents.isLoading() && active.webContents.getURL()?.startsWith('https://login.invalid/'),'isolated IdP');
        const wc = active.webContents;
        const probe = code=>wc.executeJavaScript(code,true);
        active.setContentSize(500,600);
        await wait(()=>probe('innerWidth > 100 && document.querySelector("#ok") !== null'),'login layout');
        assert.ok(!view() && wc.session !== host.session);
        assert.equal(await probe('typeof require+typeof client+typeof meeting'),'undefinedundefinedundefined');
        assert.ok(await probe('navigator.mediaDevices.getUserMedia({audio:true,video:true}).then(()=>false,()=>true)'));
        assert.ok(await probe('navigator.mediaDevices.getDisplayMedia({video:true}).then(()=>false,()=>true)'));
        if (action === 'cancel') {
            await shot('09-login',wc);
            await key(wc,'Escape');
        } else await click(['focus','auth'].includes(action) ? 'ok' : action,wc);
        await wait(()=>wc.isDestroyed(),'login window disposed');
        if (action !== 'ok') {
            await wait(()=>js("!$('connecting').open"),'can retry');
            assert.ok(!view());
            const message = await js(action === 'cancel' ? "$('problem').textContent" : "$('problem').querySelector('.tag')?.textContent");
            assert.ok(message.includes({cancel:'取消',invalid:'CALLBACK',denied:'LOGIN_DENIED',expired:'EXPIRED',focus:'FOCUS_AUTH',auth:'AUTH'}[action]));
            if (action === 'focus') {
                await shot('focus-rejected');
                await diagnostics(false);
            }
        } else await connected();
        assert.equal(visits,0);
    }
}
module.exports = {fixture,verify,current:()=>active,matches:value=>!!issued && value === issued};
