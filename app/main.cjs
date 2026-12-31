const { app, BrowserWindow, desktopCapturer, dialog, ipcMain, session } = require('electron');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { room, address, sameOrigin, canCapture } = require('./policy.cjs');
const installProbe = require('./probe.cjs');

const home = path.join(__dirname, 'index.html');
const sandbox = { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true };
let panel, primary, guest, meeting;

function state(message) {
    if (!panel.isDestroyed()) panel.webContents.send('state', Boolean(primary), message);
}

function stopGuest() {
    guest?.destroy();
    guest = undefined;
}

function leave() {
    stopGuest();
    primary?.destroy();
    primary = meeting = undefined;
    state('会议窗口已关闭');
}

function restrict(win, origin, sharing) {
    const wc = win.webContents;
    const ses = wc.session;
    const trusted = () => !wc.isDestroyed() && sameOrigin(wc.getURL(), origin);
    ses.on('will-download', event => event.preventDefault());
    // Use the web login flow. The official Electron flow expects its own SDK and deep links.
    ses.setUserAgent(ses.getUserAgent().replace(/Electron\/[^ ]+ ?/, ''));
    const approved = new Set([origin]);
    function authorize(url, popup = false) {
        let destination;
        try { destination = new URL(url); } catch { return false; }
        if (destination.protocol !== 'https:' || destination.username || destination.password) return false;
        if (sharing) return !popup && destination.origin === origin;
        if (!popup && approved.has(destination.origin)) return true;
        const allow = dialog.showMessageBoxSync(win, {
            message: popup ? '允许打开登录窗口？' : '允许跳转至登录服务？',
            detail: destination.origin + '\n仅在你发起登录且信任此站点时继续。该页面无设备权限。',
            buttons: ['取消', '继续'], defaultId: 0, cancelId: 0
        }) === 1;
        if (allow) approved.add(destination.origin);
        return allow;
    }
    function guard(contents) {
        contents.on('will-navigate', event => {
            if (!authorize(event.url)) event.preventDefault();
        });
        contents.on('will-redirect', event => {
            if (event.isMainFrame && !authorize(event.url)) event.preventDefault();
        });
    }
    guard(wc);
    wc.setWindowOpenHandler(({ url }) => {
        if (!trusted() || !authorize(url, true)) return { action: 'deny' };
        return {
            action: 'allow',
            overrideBrowserWindowOptions: {
                parent: win, width: 660, height: 800, autoHideMenuBar: true,
                webPreferences: { ...sandbox, session: ses }
            }
        };
    });
    wc.on('did-create-window', child => {
        guard(child.webContents);
        child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        win.once('closed', () => { if (!child.isDestroyed()) child.destroy(); });
    });
    // Device checks must never pre-authorize a getUserMedia request.
    ses.setPermissionCheckHandler(() => false);
    ses.setPermissionRequestHandler((sender, permission, done, details) => {
        if (sender !== wc || !trusted() || !sameOrigin(details.securityOrigin || details.requestingUrl, origin)
            || !canCapture(sharing, permission, details)) return done(false);
        const devices = details.mediaTypes.map(type => type === 'audio' ? '麦克风' : '摄像头');
        const response = dialog.showMessageBoxSync(win, {
            message: origin + ' 请求使用' + devices.join('、'),
            buttons: ['拒绝', '允许本次请求'], defaultId: 0, cancelId: 0
        });
        done(response === 1 && trusted());
    });
    let selecting = false;
    ses.setDisplayMediaRequestHandler(async (request, done) => {
        if (selecting || !trusted() || !request.userGesture || !request.videoRequested
            || request.frame !== wc.mainFrame || !sameOrigin(request.securityOrigin, origin)) return done({});
        selecting = true;
        let selected;
        try {
            const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
            if (sources.length && trusted() && request.frame === wc.mainFrame) {
                const choice = dialog.showMessageBoxSync(win, {
                    message: origin + ' 将看到所选整屏',
                    detail: sharing ? '附带立体声测试音，系统声关闭' : '系统声关闭',
                    buttons: ['取消', ...sources.map((source, i) => (i + 1) + ' · ' + source.name)],
                    defaultId: 0, cancelId: 0
                });
                selected = sources[choice - 1];
            }
        } catch {
            state('无法获取屏幕，请检查桌面权限和共享服务。');
        } finally {
            selecting = false;
            done(selected && trusted() && request.frame === wc.mainFrame ? { video: selected } : {});
        }
    });
}

function conference(sharing, setupLocalTest) {
    const target = meeting;
    const title = sharing ? '共享访客 · 静音接收 · 测试音' : '主会议';
    const win = new BrowserWindow({
        width: 1100, height: 760, title: title + ' | ' + target.origin,
        webPreferences: { ...sandbox, partition: 'meeting-' + randomUUID(), backgroundThrottling: false }
    });
    win.on('page-title-updated', event => event.preventDefault());
    const wc = win.webContents;
    restrict(win, target.origin, sharing);
    if (sharing) {
        wc.setAudioMuted(true);
        wc.on('dom-ready', async () => {
            try {
                if (!sameOrigin(wc.getURL(), target.origin)
                    || !await wc.executeJavaScript('(' + installProbe.toString() + ')()')) throw Error();
                state('共享访客已加载，请确认访客入会后点击共享屏幕。');
            } catch {
                if (!win.isDestroyed()) win.destroy();
                state('无法初始化测试音，已关闭共享访客。');
            }
        });
    }
    win.on('closed', () => {
        if (win === primary) leave();
        if (win === guest) guest = undefined;
    });
    wc.on('render-process-gone', () => win.destroy());
    setupLocalTest?.(wc, sharing);
    wc.loadURL(address(target, sharing)).catch(() => {
        if (!win.isDestroyed()) {
            win.destroy();
            state('会议加载失败，请检查地址、证书和网络。');
        }
    });
    return win;
}

function bind(channel, handler) {
    ipcMain.on(channel, (event, ...args) => {
        if (event.sender === panel.webContents && event.senderFrame === panel.webContents.mainFrame
            && event.senderFrame.url === pathToFileURL(home).href) handler(...args);
    });
}

app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    panel = new BrowserWindow({
        width: 720, height: 700,
        webPreferences: { ...sandbox, preload: path.join(__dirname, 'preload.cjs') }
    });
    panel.webContents.on('will-navigate', event => event.preventDefault());
    panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    panel.on('closed', () => { leave(); app.quit(); });
    bind('join', (url, name) => {
        if (primary) return primary.focus();
        try {
            meeting = room(url, name);
            primary = conference(false);
            state('请在主会议中完成登录或访客入会，结束时点击退出全部会议。');
        } catch {
            state('请输入完整 HTTPS 房间链接和昵称，请移除查询参数、片段及凭据。');
        }
    });
    bind('share', () => {
        if (!primary) return;
        if (guest) return guest.focus();
        guest = conference(true);
    });
    bind('stop', stopGuest);
    bind('leave', leave);
    await panel.loadFile(home);
    if (process.argv.includes('--smoke')) {
        const passed = await require('./smoke.cjs')(panel, installProbe, { conference, setRoom: value => { meeting = value; } });
        if (passed) {
            const marker = 'JITSI_PLUS_SMOKE_OK';
            console.log(marker);
            if (process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_TEMP) {
                require('node:fs').writeFileSync(path.join(process.env.RUNNER_TEMP, 'jitsi-smoke.txt'), marker + '\n', { flag: 'wx' });
            }
        }
        app.exit(passed ? 0 : 1);
    }
}).catch(error => { console.error(error.name); app.exit(1); });
