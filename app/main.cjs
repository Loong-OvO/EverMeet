const { app, BrowserWindow, WebContentsView, globalShortcut, clipboard, Menu, dialog, ipcMain, session } = require('electron');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
// Keep the original profile in place. Chromium partitions and localStorage
// must use the same directory as site trust and audio preferences.
if (!app.commandLine.hasSwitch('user-data-dir')) {
    const profile = path.join(app.getPath('appData'),'jitsi-plus');
    require('node:fs').mkdirSync(profile,{recursive:true,mode:0o700});
    app.setPath('userData',profile);
    app.setPath('sessionData',profile);
}
const { room, address, sameOrigin, canCapture } = require('./policy.cjs');
const installProbe = require('./probe.cjs');
const shareAudio = require('./share-audio.js');

const { broker, installDisplay, systemPicker } = require('./capture/display.cjs');
const { capability } = require('./capture/audio.cjs');
const { profile, label, guestAddress, guestMedia, systemSession } = require('./capture/session.cjs');
const { invoke, recentRoom, bindings } = require('./control.cjs');
const createMedia = require('./media.cjs');
let display, primaryDisplay, audioSession, verifiedAt, failure = '';
let shareProfile = profile(), token, guestId, primaryId, started, paired, guestTimer, ownLink;
function tell(wc, command, value) {
    return invoke(wc,meeting.origin,command,value);
}
async function updateGuest(data, stats) {
    const share = guest;
    if (!share || !data.joined) return;
    const remote = await tell(share,'state',{}).catch(() => null);
    if (share !== guest) return;
    stats.guest = remote?.meetingStats ?? null;
    if (!remote?.joined || !remote.id) {
        if (guestId) return failGuest('共享成员已离开，请重新开启共享。');
        if (Date.now() - guestTimer > 180000) return failGuest('共享成员入会超时，请重试。');
        notice = '请在共享窗口加入会议';
        return;
    }
    if (!primaryId) primaryId = data.id;
    if (shareProfile.systemAudio && !capability().available) return failGuest('声音隔离不可用，已停止共享。');
    if (!paired && Date.now() - guestTimer > 180000) return failGuest('共享身份确认超时，请重新加入。');
    if (primaryId !== data.id || (guestId && guestId !== remote.id)) return stopGuest();
    guestId = remote.id;
    ownLink = '1:owner:' + guestId + ':' + token;
    const guestLink = '1:guest:' + data.id + ':' + token;
    const confirmed = data.members.some(p => p.id === guestId && p.link === guestLink)
        && remote.members.some(p => p.id === data.id && p.link === ownLink);
    if (paired && !confirmed) return failGuest('共享身份已失效，请重新加入。');
    if (!paired && !confirmed) {
        await Promise.all([tell(primary,'bind',ownLink),tell(share,'bind',guestLink)]);
        if (share !== guest) return;
        notice = '双方正在确认共享身份';
        return;
    }
    if (remote.bindingConfirmed !== true || data.bindingConfirmed !== true) return failGuest('无法确认共享身份，请重新加入。');
    if ((shareProfile.systemAudio || shareProfile.tone) && remote.shareAudioBlocked) {
        Object.assign(data,guestMedia({shareAudioBlocked:true},{},false,false));
        return failGuest('会议禁用了访客声音，已停止共享。');
    }
    if (!sameOrigin(share.getURL(),meeting.origin)) return stopGuest();
    const live = await Promise.race([
        share.executeJavaScript("window.plusShare('report')", false),
        new Promise((_, reject) => setTimeout(reject,3000))
    ]);
    if (share !== guest) return;
    paired = true;
    verifiedAt = performance.now();
    if (started && !live.capturing) return stopGuest();
    const screen = display?.live;
    if (shareProfile.systemAudio && !audioSession && (!shareProfile.video || (screen && live.video))) {
        audioSession = systemSession({
            wc:share, win:BrowserWindow.fromWebContents(share), origin:meeting.origin,
            valid:() => share === guest && joined && paired && performance.now()-verifiedAt < 6000
                && (!shareProfile.video || Boolean(display?.live)),
            failed:reason => { if (guest === share) failGuest(reason); }
        });
    }
    started = live.capturing;
    const video = Boolean(screen && live.video);
    const audio = Boolean(live.sound && (shareProfile.tone || audioSession?.live));
    Object.assign(data,guestMedia(remote,live,video,audio));
    const systemAudio = Boolean(live.systemAudio && audioSession?.live);
    data.capture = { paired, video, systemAudio, requested:label(shareProfile),
        pending:Boolean(audioSession && !systemAudio), screen, tone:shareProfile.tone && data.shareAudio };
    const parts = [];
    if (video) parts.push(screen.label);
    if (audioSession && !systemAudio) parts.push('等待系统声音授权或初始化');
    notice = parts.join('，') || (systemAudio ? '' : '身份已确认，请在共享窗口点击“共享屏幕”。');
}
const attach = require('./bridge.cjs');
let keys;
const meetingWindow = require('./meeting-window.cjs');
const totals = require('./meeting-totals.cjs')();
let pageEpoch = 0;
let controls;
let view, pending = false, joined = false, notice = '';
const sdkHost = require('./sdk/host.cjs');
const {trustedSites,roomName} = require('./sdk/policy.cjs');
const rehearsal = !app.isPackaged && process.argv.includes('--offline-sdk')
    && process.env.PLUS_SDK_TEST === 'isolated' && app.commandLine.hasSwitch('use-fake-device-for-media-stream');
let sdk, pendingTrust, sites, fixture;
const interaction = !app.isPackaged && process.argv.includes('--offline-ui');
const smoke = process.argv.includes('--smoke') && !interaction;
const hotkeys = require('./shortcuts.cjs').shortcuts(interaction ? {register:()=>false} : globalShortcut,{
    mic:() => {
        if (primary && joined) tell(primary,'mic').catch(() => state('麦克风切换失败'));
    },
    stop:() => { stopPrimary(); stopGuest(); }
});
const viewer = require('./viewer.cjs')(tell,hotkeys);
function shortcuts() {
    try {
        keys = hotkeys.apply(meeting.keys);
    } catch {
        keys = hotkeys.apply({mic:'Control+Shift+M',stop:'Control+Shift+X'});
    }
    meeting.keys = keys.map;
}
if (interaction) {
    app.commandLine.appendSwitch('use-fake-device-for-media-stream');
    app.commandLine.appendSwitch('ozone-override-screen-size','1440,1000');
    app.setPath('userData',require('node:fs').mkdtempSync(path.resolve(__dirname,'../node_modules/.ui-offline-')));
    app.setPath('sessionData',app.getPath('userData'));
}
if (process.platform === 'linux' && !app.commandLine.hasSwitch('enable-features')) {
    app.commandLine.appendSwitch('enable-features','WebRTCPipeWireCapturer');
}
const home = path.join(__dirname, 'index.html');
const sandbox = { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true };
let panel, primary, guest, meeting;

function state(message) {
    if (primary) notice = message;
    if (panel && !panel.isDestroyed() && !panel.webContents.isDestroyed() && !panel.webContents.isCrashed()) {
        panel.webContents.send('state', Boolean(primary), message);
    }
}

function failGuest(reason) {
    stopGuest();
    failure = reason;
    state(reason);
}

function stopGuest() {
    audioSession?.stop();
    audioSession = undefined;
    verifiedAt = 0;
    if (primary && ownLink) tell(primary,'bind','').catch(() => {});
    notice = '';
    ownLink = token = guestId = primaryId = undefined;
    started = paired = false;
    const old = guest;
    guest = undefined;
    display?.stop();
    display = undefined;
    if (old && !old.isDestroyed()) BrowserWindow.fromWebContents(old)?.destroy();
}

function leave(retry = false) {
    controls?.close();
    controls = undefined;
    pendingTrust = undefined;
    sdk?.close();
    if (retry === true) totals.reconnect();
    else totals.reset();
    restarting = undefined;
    viewer.close();
    hotkeys.release();
    failure = '';
    primaryDisplay?.stop();
    primaryDisplay = undefined;
    stopGuest();
    if (view && !panel.isDestroyed()) panel.contentView.removeChildView(view);
    view = undefined;
    const old = primary;
    primary = undefined;
    if (old && !old.isDestroyed()) old.close({ waitForBeforeUnload: false });
    joined = false;
    notice = '';
    primary = meeting = undefined;
    state('会议窗口已关闭');
}

function restrict(win, origin, sharing, wc) {
    const ses = wc.session;
    const trusted = () => !wc.isDestroyed() && sameOrigin(wc.getURL(), origin);
    ses.on('will-download', event => event.preventDefault());
    // Use the web login flow. The official Electron flow expects its own SDK and deep links.
    ses.setUserAgent(ses.getUserAgent().replace(/Electron\/[^ ]+ ?/, ''));
    const approved = new Set([origin]);
    function authorize(url, popup = false, child = false) {
        let destination;
        try { destination = new URL(url); } catch { return false; }
        if (destination.protocol !== 'https:' || destination.username || destination.password) return false;
        if (sharing) return !popup && destination.origin === origin;
        if (!popup && !child) {
            if (destination.origin === origin) return true;
            state('已阻止跨站跳转，请核对会议地址或使用主持人登录。');
            return false;
        }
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
            if (!authorize(event.url,false,contents !== wc)) event.preventDefault();
        });
        contents.on('will-redirect', event => {
            if (event.isMainFrame && !authorize(event.url,false,contents !== wc)) event.preventDefault();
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
    ses.setPermissionCheckHandler((page, permission, url) => permission === 'fullscreen'
        && page === wc && trusted() && sameOrigin(url,origin));
    ses.setPermissionRequestHandler((sender, permission, done, details) => {
        if (permission === 'fullscreen') return done(sender === wc && trusted() && details.isMainFrame);
        if (sender !== wc || !trusted() || !sameOrigin(details.securityOrigin || details.requestingUrl, origin)
            || !canCapture(sharing, permission, details)) return done(false);
        const devices = details.mediaTypes.map(type => type === 'audio' ? '麦克风' : '摄像头');
        const response = dialog.showMessageBoxSync(win, {
            message: origin + ' 请求使用' + devices.join('、'),
            buttons: ['拒绝', '允许本次请求'], defaultId: 0, cancelId: 0
        });
        done(response === 1 && trusted());
    });
    wc.once('destroyed', () => {
        for (const popup of BrowserWindow.getAllWindows()) {
            if (popup !== panel && popup.webContents.session === ses && popup.webContents !== wc) popup.destroy();
        }
        ses.clearStorageData().catch(() => {});
        ses.closeAllConnections().catch(() => {});
    });
    // All remote display-capture requests (including legacy desktop constraints)
    // stay denied. The trusted broker alone can issue a one-shot screen grant.
    const source = broker({
        wc, win, origin, profile:sharing ? shareProfile : null, report:reason => {
            if (wc !== (sharing ? guest : primary)) return;
            if (!sharing) failure = reason;
            state(reason);
        },
        allowed:() => trusted() && joined && (sharing
            ? wc === guest && paired && shareProfile.video && performance.now()-verifiedAt < 6000
            : wc === primary && !guest),
        ended:reason => {
            if (sharing && wc === guest) failGuest(reason || '共享已停止。');
            else if (!sharing && wc === primary && reason) state(reason);
        }
    }, interaction ? { ...require('electron'), ...require('../test/canvas-display.cjs')(undefined,() => require('../test/interaction.cjs').choice ?? 1) } : undefined);
    if (sharing) display = source;
    else primaryDisplay = source;
}

function openGuest(options) {
    if (!primary || !joined) return;
    if (primaryDisplay?.busy || restarting) return state('请先停止当前共享。');
    if (options.systemAudio && interaction) return state('离线界面测试不采集系统声音。');
    if (options.systemAudio) {
        const info = capability();
        if (!info.available) return state(info.reason);
    }
    stopGuest();
    failure = '';
    // Freeze the selection per guest, including restarts from its native menu.
    shareProfile = { ...options };
    if (options.systemAudio) shareProfile.audio = shareAudio.target(meeting.sound);
    else delete shareProfile.audio;
    token = randomUUID();
    guestTimer = Date.now();
    guest = conference(true);
}

let restarting;
async function startPrimary(options, reselect = false) {
    const source = primaryDisplay;
    const wc = primary;
    if (guest || !joined || !source || restarting || (reselect ? !source.live : source.busy)) return;
    failure = '';
    try {
        if (reselect) {
            source.stop();
            restarting = source;
            // Wait for the web client to remove its old desktop track before
            // calling its toggle. A late stop or navigation cancels the restart.
            for (let i=0;i<20;i++) {
                await new Promise(r => setTimeout(r,150));
                if (restarting !== source || wc !== primary || !joined || guest) return;
                if (!await tell(wc,'hasDesktop')) break;
                if (i === 19) throw Error('desktop still active');
            }
            if (restarting !== source || wc !== primary || !joined || guest) return;
        }
        if (source.busy) return;
        source.arm(options);
        await tell(wc,'primaryShare');
    } catch {
        if (source === primaryDisplay && !source.live && (!reselect || restarting === source)) {
            source.stop();
            failure = '无法启动选屏，请使用会议网页的共享屏幕。';
            state(failure);
        }
    } finally {
        if (restarting === source) restarting = undefined;
    }
}
function stopPrimary() {
    restarting = undefined;
    primaryDisplay?.stop();
}

function guestMenu(win, wc) {
    const info = capability();
    function restart(video, systemAudio) {
        if (wc !== guest) return;
        openGuest({ ...shareProfile, tone:false, video, systemAudio });
    }
    win.setMenu(Menu.buildFromTemplate([{ label:'共享', submenu:[
        { label:'更换屏幕或模式需重新入会', enabled:false },
        { label:systemPicker()?'仅画面':'仅整屏', click:() => restart(true,false) },
        { label:'仅系统声音', enabled:info.available, click:() => restart(false,true) },
        { label:systemPicker()?'画面和系统声音':'整屏和系统声音', enabled:info.available, click:() => restart(true,true) },
        { type:'separator' },
        { label:'停止共享', click:() => { if (wc === guest) stopGuest(); } }
    ] }]));
}

function conference(sharing, setupLocalTest) {
    const target = meeting;
    const url = sharing ? guestAddress(target,shareProfile,attach.guestAddress) : address(target,false);
    const title = sharing ? '共享窗口（' + label(shareProfile) + '）' : '主会议';
    const preferences = { ...sandbox, preload:path.join(__dirname,'capture/receiver.cjs'), partition: 'meeting-' + randomUUID(), backgroundThrottling: false };
    if (!sharing) {
        view = new WebContentsView({ webPreferences: preferences });
        panel.contentView.addChildView(view);
        view.setVisible(false);
        controls = meetingWindow(panel,view,target.origin,sandbox,hotkeys,leave);
        if (!interaction && !process.argv.includes('--smoke')) panel.maximize();
    }
    const win = sharing ? new BrowserWindow({
        width: 1100, height: 760, title: title + '  ' + target.origin,
        webPreferences: preferences
    }) : panel;
    const wc = sharing ? win.webContents : view.webContents;
    wc.on('page-title-updated', event => event.preventDefault());
    restrict(win, target.origin, sharing, wc);
    wc.on('dom-ready', () => {
        if (sameOrigin(wc.getURL(), target.origin)) wc.executeJavaScript('(' + installDisplay.toString() + ')();(' + attach.toString() + ')(' + JSON.stringify(sharing ? {} : target.devices || {}) + ',' + createMedia.toString() + ')').catch(() => {});
    });
    if (sharing) {
        wc.on('will-prevent-unload', event => event.preventDefault());
        wc.setAudioMuted(true);
        guestMenu(win,wc);
        wc.on('did-start-navigation', event => {
            if (wc === guest && paired && event.isMainFrame && !event.isSameDocument) stopGuest();
        });
        wc.on('dom-ready', async () => {
            try {
                if (!sameOrigin(wc.getURL(), target.origin)
                    || !await wc.executeJavaScript(installProbe.source(shareProfile))) throw Error();
                state('请在共享窗口加入会议。');
            } catch {
                if (!win.isDestroyed()) win.destroy();
                state('无法开始采集，已关闭共享窗口。');
            }
        });
    }
    // The first load may be an explicit retry. A subsequent navigation
    // replaces the room, even when Electron reuses the same WebContents.
    let loaded = false;
    if (!sharing) wc.once('dom-ready', () => { loaded = true; });
    if (!sharing) wc.on('did-start-navigation', event => {
        if (wc === primary && event.isMainFrame && !event.isSameDocument) {
            pageEpoch++;
            if (loaded) totals.reset();
            joined = false;
            viewer.close();
            stopGuest();
        }
    });
    wc.on('destroyed', () => {
        if (wc === primary) leave();
        if (wc === guest) { guest = undefined; stopGuest(); }
    });
    wc.on('unresponsive', () => {
        if (wc === guest || wc === primary) stopGuest();
        if (wc === primary) primaryDisplay?.stop();
    });
    wc.on('render-process-gone', () => sharing ? win.destroy() : leave());
    if (interaction) require('../test/interaction.cjs').intercept(wc,sharing);
    setupLocalTest?.(wc, sharing);
    wc.loadURL(url).catch(() => {
        if (!wc.isDestroyed() && (sharing ? guest === wc : primary === wc)) {
            if (sharing) win.destroy(); else leave();
            state('会议加载失败，请检查地址、证书和网络。');
        }
    });
    return wc;
}

function bind(channel, handler) {
    ipcMain.on(channel, (event, ...args) => {
        if (event.sender === panel.webContents && event.senderFrame === panel.webContents.mainFrame
            && event.senderFrame.url === pathToFileURL(home).href) handler(...args);
    });
}

if (rehearsal) app.on('window-all-closed',()=>{});
app.on('before-quit', () => { stopGuest(); primaryDisplay?.stop(); });
// The installed macOS application uses its bundle icon. Other platforms
// also need a window icon for detached viewers and the task switcher.
if (process.platform !== 'darwin') {
    const icon = path.join(__dirname,'../assets/icons/EverMeet-256.png');
    app.on('browser-window-created', (_event, win) => win.setIcon(icon));
}
app.whenReady().then(async () => {
    // AppRun can add this switch on hosts without user namespaces, even
    // when the desktop entry is clean. Never load a meeting in that mode.
    if (process.platform === 'linux' && app.commandLine.hasSwitch('no-sandbox')
        && !(smoke && process.env.GITHUB_ACTIONS === 'true')) {
        console.error('EVERMEET_SANDBOX_REQUIRED');
        if (!app.commandLine.hasSwitch('headless')) dialog.showErrorBox('无法安全启动',
            '请在支持 Chromium 沙箱的环境中运行，不要禁用沙箱。');
        return app.exit(1);
    }
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    panel = new BrowserWindow({
        title:'EverMeet', backgroundColor:'#141414',
        // Ozone headless has no platform caption host for window controls.
        titleBarStyle:'hidden',
        titleBarOverlay:app.commandLine.hasSwitch('headless') ? false : { color:'#141414',symbolColor:'#ffffff',height:40 },
        width: 1000, height: 795, minWidth: 400, minHeight: 490, autoHideMenuBar: true,
        webPreferences: { ...sandbox, preload: path.join(__dirname, 'preload.cjs') }
    });
    const record = require('./diagnostics/main.cjs')(panel);
    require('./preferences.cjs').install(panel.webContents,frame=>frame && frame===panel.webContents.mainFrame
        && frame.url===pathToFileURL(home).href,{home:true});
    panel.removeMenu();
    hotkeys.listen(panel.webContents);
    function fullscreen(enabled) {
        if (panel.isFullScreen() !== enabled) panel.setFullScreen(enabled);
    }
    function windowState() {
        panel.webContents.send('fullscreen',panel.isFullScreen());
    }
    panel.on('enter-full-screen',windowState);
    panel.on('leave-full-screen',windowState);
    panel.webContents.on('did-finish-load',windowState);
    bind('fullscreen',enabled => { if (typeof enabled === 'boolean') fullscreen(enabled); });
    panel.webContents.on('will-navigate', event => event.preventDefault());
    panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // A reload or a broken control surface must not orphan remote sessions or a capture.
    panel.webContents.on('did-start-navigation', event => {
        if (event.isMainFrame && !event.isSameDocument && (primary || sdk || pendingTrust)) leave();
    });
    panel.webContents.on('render-process-gone', () => {
        leave();
        if (!panel.isDestroyed()) panel.destroy();
    });
    panel.on('unresponsive', () => {
        record('main','HUNG','main');
        stopGuest();
        primaryDisplay?.stop();
    });
    panel.on('close', leave);

    panel.on('closed', () => { if (!rehearsal) app.quit(); });
    let previewing = false;
    const previewAllowed = sender => previewing && !panel.isDestroyed() && sender === panel.webContents
        && !primary && !sdk && !pendingTrust && sender.getURL() === pathToFileURL(home).href;
    bind('preview',show=>{ previewing = show === true && !primary && !sdk && !pendingTrust; });
    panel.webContents.on('did-start-navigation',()=>{ previewing = false; });
    session.defaultSession.setPermissionCheckHandler((sender,perm)=>perm === 'media' && previewAllowed(sender));
    session.defaultSession.setPermissionRequestHandler((sender, perm, done, details) => {
        done(previewAllowed(sender) && canCapture(false,perm,details));
    });
    bind('layout', next => controls?.layout(next));
    sites = trustedSites(path.join(app.getPath('userData'),'trusted-sites.json'));
    const sendSdk = value => {
        if (!panel.isDestroyed() && !panel.webContents.isDestroyed()) panel.webContents.send('sdk',value);
    };
    function launch(target) {
        if (!sites.has(target.origin) || primary || sdk) return;
        if (target.mode === 'classic') {
            meeting = target;
            primary = conference(false);
            shortcuts();
            return state('请在会议页登录或以访客身份加入。');
        }
        sendSdk({origin:target.origin,login:target.mode === 'host'});
        sdk = sdkHost.open(panel,target,sites,(notice,code)=>{
            sdk = undefined;
            sendSdk({notice,code});
        },fixture,event=>{
            record(event.stage,event.code,event.component,event.session,event.role,event.end,event.frame,event.message,event.attempt,event.level);
            fixture?.observe?.(event);
        });
    }
    const clearing = new Set();
    bind('sites',async (origin,action)=>{
        if (primary || pendingTrust || (sdk && sdk.origin !== origin)) return;
        let message = '';
        if (origin && sites.has(origin) && !clearing.has(origin)) {
            clearing.add(origin);
            if (action === 'clear') sdk?.forget();
            else sdk?.close('已撤销站点信任');
            try {
                await require('./sdk/auth-session.cjs').clearLogin(origin);
                if (action !== 'clear') sites.set(origin,false);
                message = action === 'clear' ? '本机登录状态已清除' : '已撤销信任并清除本机登录状态';
            } catch { message = '清除失败，请检查存储权限后重试'; }
            finally { clearing.delete(origin); }
        }
        if (!panel.isDestroyed()) panel.webContents.send('sites',sites.list(),message);
    });
    bind('diagnostics-closed',()=>sdk?.resume());
    bind('cancel-sdk',()=>sdk?.close('已取消连接'));
    bind('trust',allow=>{
        const target = pendingTrust;
        pendingTrust = undefined;
        if (!target || allow !== true) return;
        try {
            sites.set(target.origin,true);
            launch(target);
        } catch { state('无法保存站点信任，请检查本机存储权限。'); }
    });
    bind('join', (url, name, options) => {
        if (smoke || primary || sdk || pendingTrust) return;
        try {
            const target = room(url,name);
            if (clearing.has(target.origin)) return state('正在清除登录状态，请稍后重试。');
            target.mode = options?.mode;
            if (!['host','guest','classic'].includes(target.mode)) return;
            if (target.mode !== 'classic') {
                try { roomName(target); } catch { return state('新会议暂支持站点根目录下的单个房间，请检查房间名。'); }
            }
            target.remember = options?.remember === true;
            target.devices = options?.devices;
            target.keys = options?.keys;
            target.sound = shareAudio.preferences(options?.sound);
            if (sites.has(target.origin)) return launch(target);
            pendingTrust = target;
            panel.webContents.send('trust',target.origin);
        } catch {
            state('请输入完整 HTTPS 房间链接和昵称，请移除查询参数、片段及凭据。');
        }
    });
    bind('control', async (command, data) => {
        if (!primary) return;
        if (command === 'invite') {
            clipboard.writeText(meeting.href);
            return state('已复制房间链接');
        }
        if (command === 'retry') {
            const target = meeting;
            leave(true);
            meeting = target;
            primary = conference(false);
            shortcuts();
            return state('正在重新连接…');
        }
        try {
            if (command === 'sound') {
                meeting.sound = shareAudio.preferences(data);
                return;
            }
            if (command === 'keys') {
                keys = hotkeys.apply(data);
                meeting.keys = keys.map;
                panel.webContents.send('keys',keys);
                return;
            }
            if (command === 'detach') {
                if (!joined) return;
                await viewer.open(primary,meeting.origin,data);
                return;
            }
            if (command === 'stopPrimary') return stopPrimary();
            if (command === 'reselect') {
                if (!joined) return;
                if (data?.independent === false) return startPrimary(profile(data),true);
                if (!guest) return;
                return openGuest(data === undefined ? shareProfile : profile(data));
            }
            if (command === 'device' && data?.kind === 'audiooutput' && audioSession) {
                failGuest('音频输出正在切换，请重新授权系统声音。');
            }
            if (command === 'shareGain') {
                if (!guest || !paired || !Number.isFinite(data) || data < 0 || data > 2) throw Error();
                await tell(guest,'shareGain',data);
                return;
            }
            const result = await invoke(primary, meeting.origin, command, data);
            if (command === 'devices') panel.webContents.send('devices', result);
        } catch {
            state(command === 'gain' ? '请打开麦克风，并关闭冲突的音频效果后重试。' : '操作失败，请检查会议连接或使用会议页内控制。');
            panel.webContents.send('rejected',command);
        }
    });
    setInterval(async () => {
        if (pending || !primary) return;
        pending = true;
        const wc = primary;
        const epoch = pageEpoch;
        try {
            const snapshot = await invoke(wc, meeting.origin,'state',meeting.devices).catch(() => null);
            if (wc !== primary || epoch !== pageEpoch || panel.isDestroyed()) return;
            joined = snapshot?.joined === true && typeof snapshot.id === 'string' && Array.isArray(snapshot.members);
            const data = joined ? snapshot : {joined:false};
            if (!joined) {
                viewer.close();
                if (guest) stopGuest();
                stopPrimary();
            }
            const stats = {guest:null};
            const currentGuest = guest;
            if (data.joined) {
                await updateGuest(data,stats).catch(() => {
                    if (currentGuest === guest) { stopGuest(); notice = '共享连接已断开'; }
                });
                if (wc !== primary || epoch !== pageEpoch) return;
                data.owners = bindings([...data.members, {id:data.id,link:ownLink}]);
                data.self = guestId;
                const verifiedGuest = guest;
                await tell(wc,'mix',{owners:data.owners,self:guestId}).catch(() => {
                    if (wc === primary && verifiedGuest && verifiedGuest === guest) failGuest('无法确认本机回放隔离，已停止共享。');
                });
                if (verifiedGuest !== guest) return;
            }
            if (wc !== primary || epoch !== pageEpoch) return;
            // The web toolbar can start a primary capture directly, without
            // startPrimary(). A previous guest failure no longer applies.
            if (primaryDisplay?.live) failure = '';
            const guestStats = guest && guest === currentGuest ? stats.guest : null;
            data.meetingStats = totals.update(snapshot?.meetingStats,guestStats);
            panel.webContents.send('media', { ...data, members: data.members || [], room: meeting.origin,
                keys, recent: recentRoom(meeting), sharing: Boolean(guest), shareMode:guest ? label(shareProfile) : '',
                audioTarget:guest && shareProfile.systemAudio ? shareProfile.audio : undefined,
                primaryScreen:primaryDisplay?.live, primaryPending:Boolean(restarting || (primaryDisplay?.busy && !primaryDisplay.live)),
                captureError:failure,
                systemAudioCapability:{ ...capability(), portal:systemPicker(), verified:audioSession?.live === true },
                message: notice || failure });
            notice = '';
        } catch {
            if (wc === primary && epoch === pageEpoch) {
                stopGuest();
                primaryDisplay?.stop();
                state('读取会议状态失败，请尝试重新连接。');
            }
        } finally { pending = false; }
    }, 900);
    bind('share', options => {
        if (!primary || !joined) return;
        if (guest) return BrowserWindow.fromWebContents(guest)?.focus();
        if (!options) return;
        try {
            const target = profile(options);
            if (options?.independent === false) return startPrimary(target);
            openGuest(target);
        } catch { state('请检查共享模式和画质设置。'); }
    });
    bind('stop', stopGuest);
    bind('leave', async () => {
        const old = primary;
        stopGuest();
        primaryDisplay?.stop();
        if (old && joined) await Promise.race([tell(old,'hangup').catch(() => {}), new Promise(r => setTimeout(r,400))]);
        if (primary === old) leave();
    });
    await panel.loadFile(home);
    if (rehearsal) {
        const test = require('../test/sdk-electron.cjs');
        fixture = test.fixture;
        try { await test(panel,()=>sdk?.contents); app.exit(0); }
        catch (error) { console.error(error.stack); app.exit(1); }
        return;
    }
    if (interaction) {
        panel.setContentSize(1060,835);
        try { await require('../test/interaction.cjs')(panel, () => primary, () => guest); app.exit(0); }
        catch (err) { console.error(err.stack); app.exit(1); }
        return;
    }
    if (smoke) {
        if (process.env.EVERMEET_EXPECTED_VERSION && app.getVersion() !== process.env.EVERMEET_EXPECTED_VERSION) {
            throw Error('Unexpected packaged application version');
        }
        const passed = await require('./smoke.cjs')(panel, installProbe, { conference, setRoom: value => { meeting = value; } });
        if (passed) {
            const marker = 'EVERMEET_SMOKE_OK';
            console.log(marker);
            if (process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_TEMP) {
                require('node:fs').writeFileSync(path.join(process.env.RUNNER_TEMP, 'evermeet-smoke.txt'), marker + '\n', { flag: 'wx' });
            }
        }
        app.exit(passed ? 0 : 1);
    }
}).catch(error => { console.error(error.name); app.exit(1); });
