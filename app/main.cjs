const { app, BrowserWindow, WebContentsView, globalShortcut, clipboard, Menu, dialog, ipcMain, session } = require('electron');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { room, address, sameOrigin, canCapture } = require('./policy.cjs');
const installProbe = require('./probe.cjs');

const { broker, installDisplay } = require('./capture/display.cjs');
const { capability } = require('./capture/audio.cjs');
const { profile, label, guestAddress, guestMedia, systemSession } = require('./capture/session.cjs');
const { invoke, recentRoom, bindings } = require('./control.cjs');
const createMedia = require('./media.cjs');
let display, primaryDisplay, audioSession, verifiedAt, failure = '';
let shareProfile = profile(), token, guestId, primaryId, started, paired, guestTimer, ownLink;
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
    if (remote.bindingConfirmed === false || data.bindingConfirmed === false) return stopGuest();
    if ((shareProfile.systemAudio || shareProfile.tone) && remote.shareAudioBlocked) {
        Object.assign(data,guestMedia({shareAudioBlocked:true},{},false,false));
        return failGuest('会议禁用了访客音频传输，已停止共享。');
    }
    paired = true;
    if (!sameOrigin(share.getURL(),meeting.origin)) return stopGuest();
    const live = await Promise.race([
        share.executeJavaScript("window.plusShare('state')"),
        new Promise((_, reject) => setTimeout(reject,3000))
    ]);
    if (share !== guest) return;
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
    const settings = screen || live.settings;
    data.capture = { paired, video, systemAudio, requested:label(shareProfile),
        pending:Boolean(audioSession && !systemAudio), screen, tone:shareProfile.tone && data.shareAudio };
    const parts = [];
    if (video) parts.push(screen.label + (settings.width ? ' · ' + settings.width + ' × ' + settings.height : ''));
    if (systemAudio) parts.push(remote.shareAudioSender === false ? '系统声音已采集 · 发送待协商' : '系统声音');
    else if (audioSession) parts.push('系统声音待确认');
    else if (data.shareAudio) parts.push('诊断音');
    else if (video) parts.push('仅画面');
    notice = parts.length ? (video || systemAudio ? '正在共享 · ' : '') + parts.join(' · ')
        : '已确认绑定 · 在共享窗口点击共享屏幕，或从共享菜单切换模式';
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
if (process.platform === 'linux' && !app.commandLine.hasSwitch('enable-features')) {
    app.commandLine.appendSwitch('enable-features','WebRTCPipeWireCapturer');
}
const home = path.join(__dirname, 'index.html');
const sandbox = { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true };
let panel, primary, guest, meeting;

function state(message) {
    if (primary) notice = message;
    if (panel && !panel.isDestroyed()) panel.webContents.send('state', Boolean(primary), message);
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
    ownLink = token = guestId = primaryId = undefined;
    started = paired = false;
    const old = guest;
    guest = undefined;
    display?.stop();
    display = undefined;
    if (old && !old.isDestroyed()) BrowserWindow.fromWebContents(old)?.destroy();
}

function leave() {
    globalShortcut.unregisterAll();
    failure = '';
    primaryDisplay?.stop();
    primaryDisplay = undefined;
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
    // All remote display-capture requests (including legacy desktop constraints)
    // stay denied. The trusted broker alone can issue a one-shot screen grant.
    const source = broker({
        wc, win, origin, profile:sharing ? shareProfile : null, report:state,
        allowed:() => trusted() && (sharing ? wc === guest && paired && shareProfile.video : wc === primary),
        ended:reason => {
            if (sharing && wc === guest) failGuest(reason || '共享已停止。');
            else if (!sharing && wc === primary && reason) state(reason);
        }
    });
    if (sharing) display = source;
    else primaryDisplay = source;
}

function openGuest(options) {
    if (!primary || !joined) return;
    stopGuest();
    if (options.systemAudio) {
        const info = capability();
        if (!info.available) return failGuest(info.reason);
    }
    failure = '';
    shareProfile = options;
    token = randomUUID();
    guestTimer = Date.now();
    guest = conference(true);
}

function guestMenu(win, wc) {
    function restart(video, systemAudio) {
        if (wc !== guest) return;
        openGuest({ ...shareProfile, tone:false, video, systemAudio });
    }
    win.setMenu(Menu.buildFromTemplate([{ label:'共享', submenu:[
        { label:'重新选屏或切换模式将重新加入访客', enabled:false },
        { label:'仅整屏', click:() => restart(true,false) },
        { label:'仅系统声音', click:() => restart(false,true) },
        { label:'整屏和系统声音', click:() => restart(true,true) },
        { type:'separator' },
        { label:'停止共享', click:() => { if (wc === guest) stopGuest(); } }
    ] }]));
}

function conference(sharing, setupLocalTest) {
    const target = meeting;
    const url = sharing ? guestAddress(target,shareProfile,attach.guestAddress) : address(target,false);
    const title = sharing ? '共享访客 · ' + label(shareProfile) : '主会议';
    const preferences = { ...sandbox, preload:path.join(__dirname,'capture/receiver.cjs'), partition: 'meeting-' + randomUUID(), backgroundThrottling: false };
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
        if (sameOrigin(wc.getURL(), target.origin)) wc.executeJavaScript('(' + installDisplay.toString() + ')();(' + attach.toString() + ')(' + JSON.stringify(sharing ? {} : target.devices || {}) + ',' + createMedia.toString() + ')').catch(() => {});
    });
    if (sharing) {
        wc.setAudioMuted(true);
        guestMenu(win,wc);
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
                state('无法初始化采集，已关闭共享访客。');
            }
        });
    }
    if (!sharing) wc.on('did-start-navigation', event => {
        if (wc === primary && event.isMainFrame && !event.isSameDocument) stopGuest();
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

app.on('before-quit', () => { stopGuest(); primaryDisplay?.stop(); });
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
            if (command === 'reselect') {
                if (!guest || !joined) return;
                return openGuest(data === undefined ? shareProfile : profile(data));
            }
            if (command === 'device' && data?.kind === 'audiooutput' && audioSession) {
                failGuest('音频输出正在切换，请重新授权系统声音。');
            }
            if (command === 'shareGain') {
                if (!guest || !paired || !Number.isFinite(data) || data < 0 || data > 2) throw Error();
                // The updated bridge validates the paired guest and controls only
                // the actual outbound source. Never retry a rejected gain directly.
                if (typeof attach.guestAddress === 'function') await tell(guest,'shareGain',data);
                else await guest.executeJavaScript("window.plusShare('gain'," + data + ")");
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
                const verifiedGuest = guest;
                await tell(wc,'mix',{owners:data.owners,self:guestId}).catch(() => {});
                if (verifiedGuest !== guest) return;
            }
            if (wc !== primary) return;
            panel.webContents.send('media', { ...data, members: data.members || [], room: meeting.origin,
                keys, recent: recentRoom(meeting), sharing: Boolean(guest),
                primaryScreen:primaryDisplay?.live, captureError:failure,
                systemAudioCapability:{ ...capability(), verified:audioSession?.live === true },
                message: notice || failure || (primaryDisplay?.live ? '主会议正在共享 · ' + primaryDisplay.live.label : '')
                    || (joined ? '已入会 · 系统声关闭' : '等待入会 · 在会议页登录或以访客加入，失败时打开控制台重连') });
            notice = '';
        } catch { if (wc === primary) state('读取会议状态失败，请尝试重新连接。'); } finally { pending = false; }
    }, 900);
    bind('share', options => {
        if (!primary || !joined) return;
        if (guest) return BrowserWindow.fromWebContents(guest)?.focus();
        try { openGuest(profile(options)); } catch { state('请检查共享模式、尺寸和帧率'); }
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
