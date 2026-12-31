const { app, BrowserWindow, WebContentsView, globalShortcut, clipboard, desktopCapturer, dialog, ipcMain, session } = require('electron');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { room, address, sameOrigin, canCapture } = require('./policy.cjs');
const installProbe = require('./probe.cjs');

const { invoke, recentRoom, bindings, preset } = require('./control.cjs');
const createMedia = require('./media.cjs');
let shareProfile = preset(), token, guestId, primaryId, started, paired, guestTimer, ownLink;
function tell(wc, command, value) {
    return invoke(wc,meeting.origin,command,value);
}
async function updateGuest(data) {
    const share = guest;
    if (!share || !data.joined) return;
    const remote = await Promise.race([
        tell(share,'state',{}).catch(() => null),
        new Promise(resolve => setTimeout(() => resolve(null),4500))
    ]);
    if (share !== guest) return;
    if (!remote?.joined || !remote.id) {
        if (guestId || Date.now() - guestTimer > 180000) stopGuest();
        else notice = '等待共享访客入会 · 访客被拒时可断开共享';
        return;
    }
    if (!primaryId) primaryId = data.id;
    if (!paired && Date.now() - guestTimer > 180000) return stopGuest();
    if (primaryId !== data.id || (guestId && guestId !== remote.id)) return stopGuest();
    guestId = remote.id;
    ownLink = '1:owner:' + guestId + ':' + token;
    const guestLink = '1:guest:' + data.id + ':' + token;
    const confirmed = data.members.some(p => p.id === guestId && p.link === guestLink)
        && remote.members.some(p => p.id === data.id && p.link === ownLink);
    if (paired && !confirmed) return stopGuest();
    if (!paired && !confirmed) {
        await Promise.all([tell(primary,'bind',ownLink),tell(share,'bind',guestLink)]);
        if (share !== guest) return;
        notice = '双方正在确认共享身份';
        return;
    }
    paired = true;
    if (!sameOrigin(share.getURL(),meeting.origin)) return stopGuest();
    const live = await share.executeJavaScript("window.plusShare('state')");
    if (share !== guest) return;
    if (started && !live.capturing) return stopGuest();
    started = live.capturing;
    data.shareAudio = live.sound;
    data.guestGain = live.volume;
    const settings = live.settings || {};
    notice = live.capturing ? '正在共享 · ' + [settings.width,settings.height].join(' × ') + ' · '
        + (live.sound ? '诊断音' : '仅画面') : '已确认绑定 · 在共享窗口点击共享屏幕';
}
const attach = require('./bridge.cjs');
let keys = '';
function shortcuts() {
    const failed = [];
    for (const [letter, callback] of [['M', () => {
        if (primary && joined) tell(primary,'mic').catch(() => state('麦克风切换失败'));
    }],['X',stopGuest]]) {
        try {
            if (!globalShortcut.register('Control+Shift+' + letter,callback)) failed.push(letter);
        } catch { failed.push(letter); }
    }
    keys = failed.length ? '快捷键不可用或已占用 · ' + failed.join(' / ') : '已注册全局快捷键';
}
let view, pending = false, joined = false, notice = '';
function layout(top, side) {
    if (!view || !Number.isInteger(top) || top < 42 || top > 300) return;
    const [width,height] = panel.getContentSize();
    view.setVisible(!side || width >= 850);
    view.setBounds({ x: 0, y: top, width: width - (side && width >= 850 ? 360 : 0), height: Math.max(1,height-top-42) });
}

const interaction = !app.isPackaged && process.argv.includes('--offline-ui');
if (interaction) require('node:fs').mkdirSync(path.resolve(__dirname,'../node_modules/.ui-offline'),{ recursive:true });
if (interaction) {
    app.commandLine.appendSwitch('use-fake-device-for-media-stream');
    app.commandLine.appendSwitch('ozone-override-screen-size','1440,1000');
    app.setPath('userData',path.resolve(__dirname,'../node_modules/.ui-offline'));
}
const home = path.join(__dirname, 'index.html');
const sandbox = { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true };
let panel, primary, guest, meeting;

function state(message) {
    if (primary) notice = message;
    if (panel && !panel.isDestroyed()) panel.webContents.send('state', Boolean(primary), message);
}

function stopGuest() {
    if (primary && ownLink) tell(primary,'bind','').catch(() => {});
    ownLink = token = guestId = primaryId = undefined;
    started = paired = false;
    const old = guest;
    guest = undefined;
    if (old && !old.isDestroyed()) BrowserWindow.fromWebContents(old)?.destroy();
}

function leave() {
    globalShortcut.unregisterAll();
    stopGuest();
    if (view) panel.contentView.removeChildView(view);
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
    let selecting = false;
    ses.setDisplayMediaRequestHandler(async (request, done) => {
        if ((sharing && (!paired || wc !== guest)) || selecting || !trusted() || !request.userGesture || !request.videoRequested
            || request.frame !== wc.mainFrame || !sameOrigin(request.securityOrigin, origin)) return done({});
        selecting = true;
        let selected;
        try {
            const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
            if (sources.length && trusted() && request.frame === wc.mainFrame) {
                const choice = dialog.showMessageBoxSync(win, {
                    message: origin + ' 将看到所选整屏',
                    detail: sharing && shareProfile.tone ? '附带立体声诊断音，系统声关闭' : '仅共享画面 · 系统声关闭',
                    buttons: ['取消', ...sources.map((source, i) => (i + 1) + ' · ' + source.name)],
                    defaultId: 0, cancelId: 0
                });
                selected = sources[choice - 1];
            }
        } catch {
            state('无法获取屏幕，请检查桌面权限和共享服务。');
        } finally {
            selecting = false;
            done(selected && trusted() && request.frame === wc.mainFrame
                && (!sharing || (wc === guest && paired)) ? { video: selected } : {});
        }
    });
}

function conference(sharing, setupLocalTest) {
    const target = meeting;
    const title = sharing ? (shareProfile.tone ? '共享访客 · 诊断音' : '共享访客 · 仅画面') : '主会议';
    const preferences = { ...sandbox, partition: 'meeting-' + randomUUID(), backgroundThrottling: false };
    if (!sharing) {
        view = new WebContentsView({ webPreferences: preferences });
        panel.contentView.addChildView(view);
        view.setVisible(false);
        if (!interaction && !process.argv.includes('--smoke')) panel.maximize();
    }
    const win = sharing ? new BrowserWindow({
        width: 1100, height: 760, title: title + ' | ' + target.origin,
        webPreferences: preferences
    }) : panel;
    const wc = sharing ? win.webContents : view.webContents;
    wc.on('page-title-updated', event => event.preventDefault());
    restrict(win, target.origin, sharing, wc);
    wc.on('dom-ready', () => {
        if (sameOrigin(wc.getURL(), target.origin)) wc.executeJavaScript('(' + attach.toString() + ')(' + JSON.stringify(sharing ? {} : target.devices || {}) + ',' + createMedia.toString() + ')').catch(() => {});
    });
    if (sharing) {
        wc.setAudioMuted(true);
        wc.on('did-start-navigation', event => {
            if (wc === guest && paired && event.isMainFrame && !event.isSameDocument) stopGuest();
        });
        wc.on('dom-ready', async () => {
            try {
                if (!sameOrigin(wc.getURL(), target.origin)
                    || !await wc.executeJavaScript('(' + installProbe.toString() + ')(' + JSON.stringify(shareProfile) + ')')) throw Error();
                state('共享访客已加载，入会后等待双方确认。');
            } catch {
                if (!win.isDestroyed()) win.destroy();
                state('无法初始化测试音，已关闭共享访客。');
            }
        });
    }
    wc.on('destroyed', () => {
        if (wc === primary) leave();
        if (wc === guest) { guest = undefined; stopGuest(); }
    });
    wc.on('unresponsive', () => {
        if (wc === guest || wc === primary) stopGuest();
    });
    wc.on('render-process-gone', () => sharing ? win.destroy() : leave());
    if (interaction) require('../test/interaction.cjs').intercept(wc,sharing);
    setupLocalTest?.(wc, sharing);
    wc.loadURL(address(target, sharing)).catch(() => {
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

app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    panel = new BrowserWindow({
        width: 1000, height: 795, minWidth: 400, minHeight: 490, autoHideMenuBar: true,
        webPreferences: { ...sandbox, preload: path.join(__dirname, 'preload.cjs') }
    });
    panel.webContents.on('will-navigate', event => event.preventDefault());
    panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    panel.on('close', leave);

    panel.on('closed', () => app.quit());
    session.defaultSession.setPermissionRequestHandler((sender, perm, done, details) => {
        done(sender === panel.webContents && !primary && sender.getURL() === pathToFileURL(home).href
            && canCapture(false, perm, details));
    });
    bind('layout', layout);
    bind('join', (url, name, options) => {
        if (primary) return panel.focus();
        try {
            meeting = room(url, name);
            meeting.remember = options?.remember === true;
            meeting.devices = options?.devices;
            primary = conference(false);
            shortcuts();
            state('请在主会议中完成登录或访客入会，结束时点击退出全部会议。');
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
            leave();
            meeting = target;
            primary = conference(false);
            shortcuts();
            return state('正在重新连接…');
        }
        try {
            if (command === 'shareGain') {
                if (!guest || !paired || !Number.isFinite(data) || data < 0 || data > 2) throw Error();
                await guest.executeJavaScript("window.plusShare('gain'," + data + ")");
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
        try {
            const data = await Promise.race([
                invoke(wc, meeting.origin,'state',meeting.devices).catch(() => ({joined:false})),
                new Promise(resolve => setTimeout(() => resolve({joined:false}), 4500))
            ]);
            if (wc !== primary || panel.isDestroyed()) return;
            if (!data.joined && guest) stopGuest();
            joined = data.joined;
            if (data.joined) {
                const currentGuest = guest;
                await updateGuest(data).catch(() => {
                    if (currentGuest === guest) { stopGuest(); notice = '共享连接已断开'; }
                });
                if (wc !== primary) return;
                data.owners = bindings([...data.members, {id:data.id,link:ownLink}]);
                data.self = paired ? guestId : undefined;
                await tell(wc,'mix',{owners:data.owners,self:guestId}).catch(() => {});
            }
            if (wc !== primary) return;
            panel.webContents.send('media', { ...data, members: data.members || [], room: meeting.origin,
                keys, recent: recentRoom(meeting), sharing: Boolean(guest),
                message: notice || (joined ? '已入会 · 系统声关闭' : '等待入会 · 在会议页登录或以访客加入，失败时打开控制台重连') });
            notice = '';
        } catch { if (wc === primary) state('读取会议状态失败，请尝试重新连接。'); } finally { pending = false; }
    }, 900);
    bind('share', options => {
        if (!primary || !joined) return;
        if (guest) return BrowserWindow.fromWebContents(guest)?.focus();
        try { shareProfile = preset(options); } catch { return state('请检查共享尺寸和帧率'); }
        token = randomUUID();
        guestTimer = Date.now();
        guest = conference(true);
    });
    bind('stop', stopGuest);
    bind('leave', async () => {
        const old = primary;
        if (old && joined) await Promise.race([tell(old,'hangup').catch(() => {}), new Promise(r => setTimeout(r,400))]);
        if (primary === old) leave();
    });
    await panel.loadFile(home);
    if (interaction) {
        panel.setContentSize(1060,835);
        try { await require('../test/interaction.cjs')(panel, () => primary, () => guest); app.exit(0); }
        catch (err) { console.error(err.message); app.exit(1); }
        return;
    }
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
