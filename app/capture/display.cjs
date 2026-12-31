const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { sameOrigin } = require('../policy.cjs');

const file = path.join(__dirname, 'display.html');
const local = pathToFileURL(file).href;

// Electron 45 combines simultaneous identical getSources calls, even for
// unrelated sessions. Do not let a new broker adopt an outstanding grant.
let selecting;
function systemPicker(platform = process.platform, env = process.env) {
    return platform==='linux' && (env.XDG_SESSION_TYPE==='wayland'
        || (!env.XDG_SESSION_TYPE && Boolean(env.WAYLAND_DISPLAY)));
}

// A delegated PipeWire choice is a single DesktopMediaID. Electron's
// generic capturer uses the window list even for screens. Never map the
// choice back to a local monitor, or filter a mixed list down to one.
function screens(sources, displays, portal=false) {
    if (portal) {
        if (!Array.isArray(sources) || sources.length!==1) return [];
        const [source] = sources;
        if (typeof source?.id!=='string' || !/^(screen|window):-?\d+:-?\d+(:s)?$/.test(source.id)) return [];
        return [{source,label:'系统所选画面'}];
    }
    return sources.filter(s => /^screen:-?\d+:\d+$/.test(s.id)
        && !(displays.length > 1 && s.id.startsWith('screen:-1:'))).map((source, i) => {
        const display = displays.find(d => String(d.id) === source.display_id);
        const name = (display?.label || source.name || '整屏').replace(/[\r\n&]/g, ' ').slice(0,80);
        const size = display ? '  ' + display.size.width + ' × ' + display.size.height : '';
        return { source, label:'屏幕 ' + (i+1) + '  ' + name + size };
    });
}

// Electron 45 groups getDisplayMedia and legacy chromeMediaSource requests
// under the same permission. Never grant that permission in a remote session.
function broker({ wc, win, origin, site=origin, profile, allowed, report, ended, trace=()=>{}, platform = process.platform }, electron = require('electron')) {
    const { BrowserWindow, desktopCapturer, dialog, MessageChannelMain, screen } = electron;
    const permissionError = '屏幕录制权限不可用，请检查 macOS 隐私与安全性设置。';
    function permitted(initial = false) {
        if (platform !== 'darwin') return true;
        try {
            const access = electron.systemPreferences.getMediaAccessStatus('screen');
            return access === 'granted' || (initial && access === 'not-determined');
        } catch { return false; }
    }
    const portal = systemPicker(platform);
    let pending, active, armed;
    function arm(target) {
        if (pending || active || armed || profile) throw Error('display in use');
        armed = { target, timer:setTimeout(() => {
            armed = undefined;
            report('未收到选屏请求，请通过会议网页共享屏幕。');
        },6000) };
    }
    function disarm() {
        clearTimeout(armed?.timer);
        armed = undefined;
    }

    function stop(reason) {
        disarm();
        const old = pending || active;
        if (!old) return;
        pending = active = undefined;
        clearInterval(old.watch);
        old.abort.abort();
        if (old.window && !old.window.isDestroyed()) old.window.destroy();
        if (old.live) {
            if (!wc.isDestroyed() && sameOrigin(wc.getURL(),origin)) {
                wc.send('plus-port',{origin,type:'plus-ended',id:old.id});
            }
            ended(reason);
        }
    }
    function removed() {
        stop('显示器配置已改变，请重新选择整屏。');
    }
    // Virtual outputs can appear during the picker. The portal owns the
    // lifetime of its stream, including revocation via track.onended.
    if (!portal) {
        screen.on('display-removed', removed);
        screen.on('display-added', removed);
    }
    wc.on('did-start-navigation', event => {
        if (event.isMainFrame && !event.isSameDocument) stop();
    });
    wc.once('destroyed', () => {
        screen.off('display-removed', removed);
        screen.off('display-added', removed);
        stop();
    });
    wc.ipc.handle('plus-pick', async (event, id) => {
        const frame = event.senderFrame;
        const valid = () => !wc.isDestroyed() && frame && frame === wc.mainFrame
            && sameOrigin(frame.url, origin) && allowed();
        if (pending || active || !valid() || typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) return false;
        const target = profile || armed?.target;
        disarm();
        const request = pending = { id, abort:new AbortController() };
        const current = () => pending === request && valid();
        let issue = '无法打开选屏服务，请检查桌面门户后重试。';
        try {
            if (!permitted(true)) {
                report(permissionError);
                return false;
            }
            if (selecting) {
                trace('RESTART_PICKER');
                report('上次选屏仍在进行，请先关闭系统选屏窗口。');
                return false;
            }
            trace(portal?'PICKER_WAYLAND':'PICKER');
            // Request both types together to use Electron's single delegated
            // picker. Never follow a refusal with another getSources call.
            if (portal) issue = '系统选源已取消或不可用，请重试。';
            selecting = desktopCapturer.getSources({
                types:portal ? ['screen','window'] : ['screen'], thumbnailSize:{width:0,height:0}
            });
            const sources = await selecting.finally(()=>{ selecting = undefined; });
            if (!current()) return false;
            if (!permitted()) {
                report(permissionError);
                return false;
            }
            if (platform === 'darwin') {
                request.watch = setInterval(() => {
                    if (!permitted() && (pending === request || active === request)) {
                        if (!request.live) report(permissionError);
                        stop(permissionError);
                    }
                },500);
            }
            const list = screens(sources, portal ? [] : screen.getAllDisplays(),portal);
            trace(list.length?'SELECTED':sources.length?'UNMAPPED':'EMPTY');
            if (!list.length) {
                report(!sources.length ? '未选择画面，可重新选择。' : portal
                    ? '系统未返回唯一可用的画面，请重新选择。' : '无法确认整屏来源，请重新选择显示器。');
                return false;
            }
            issue = '无法确认所选屏幕，请重试。';
            const { response } = await dialog.showMessageBox(win, {
                // The environment only selects a route, never grants consent.
                // Electron exposes no Linux portal flag. Require an explicit
                // confirmation even when only one source was returned.
                message: portal ? site + ' 将看到你刚在系统窗口选择的内容。若未选择，请取消。'
                    : site + ' 将看到所选整屏，包括通知和其他窗口',
                detail: target?.systemAudio ? '系统声音需要另外确认。'
                    : profile?.tone ? '将附带立体声诊断音，请先征得参会者同意。' : '仅共享画面，不采集系统声音。',
                buttons:['取消', ...list.map(s => portal ? '共享所选画面' : s.label)], defaultId:0, cancelId:0, signal:request.abort.signal
            });
            if (!current()) return false;
            if (!permitted()) {
                report(permissionError);
                return false;
            }
            if (!list[response-1]) {
                trace('CANCEL');
                report('已取消选屏，可重新选择。');
                return false;
            }
            trace('CONSENT');
            const { source, label } = list[response-1];
            issue = '无法启动本机采集组件，请重新开启共享。';
            const hidden = request.window = new BrowserWindow({
                show:false, webPreferences:{ sandbox:true, contextIsolation:true, nodeIntegration:false,
                    preload:path.join(__dirname, 'display-preload.cjs'), backgroundThrottling:false,
                    partition:'display-' + randomUUID() }
            });
            const page = hidden.webContents;
            const isLocal = () => current() && permitted() && !page.isDestroyed() && page.getURL() === local;
            page.on('console-message',event=>{
                event.preventDefault();
                if (!current() || page.isDestroyed() || page.getURL()!==local || event.frame!==page.mainFrame) return;
                const {frame,message,level}=require('../diagnostics/messages.cjs').consoleEntry(event);
                trace('LOG',frame,message,level);
            });
            let used = false;
            page.setWindowOpenHandler(() => ({ action:'deny' }));
            page.on('will-navigate', e => e.preventDefault());
            page.session.setPermissionCheckHandler(() => false);
            page.session.setPermissionRequestHandler((sender, permission, done, details) => {
                done(sender === page && isLocal() && !used && permission === 'display-capture'
                    && details.isMainFrame && details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'video');
            });
            page.session.setDisplayMediaRequestHandler((prompt, done) => {
                if (!isLocal() || used || prompt.frame !== page.mainFrame || !prompt.userGesture
                    || !prompt.videoRequested || prompt.audioRequested) {
                    // Electron can throw after rejecting a video request without a source.
                    try { done({}); } catch { /* denied */ }
                    lost();
                    return;
                }
                trace('SUPPLIED');
                used = true;
                try { done({ video:source }); }
                catch { lost(); }
            });
            function lost() {
                if (pending===request) trace('NO_TRACK');
                if (active===request) trace('CAPTURE_LOST');
                if (pending===request) report('已选屏，但系统未建立画面通道，请重新选择。');
                if (pending===request || active===request) stop('画面采集已停止。');
            }
            page.ipc.once('plus-ended', lost);
            page.once('destroyed', lost);
            page.once('render-process-gone', lost);
            page.once('unresponsive', lost);
            await hidden.loadFile(file);
            if (!isLocal()) return false;
            issue = '已选屏，但系统未返回可用画面，请重新选择。';
            const { settings, constraints, failure } = await page.executeJavaScript('window.start(' + JSON.stringify(target || null) + ',' + portal + ')', true);
            if (!current()) return false;
            if (!isLocal() || !used || failure) {
                const reasons = new Map([
                    ['surface',portal ? '系统未提供单一视频轨，请重新选择。' : '无法确认整屏范围，请选择显示器。'],
                    ['constraints','画质目标不受支持，请降低分辨率或帧率。'],
                    ['ended','所选屏幕已停止输出，请重新选择。'],
                    ['NotReadableError','已选屏，但无法读取画面，请检查共享服务。'],
                    ['NotAllowedError','系统未放行录屏，请检查授权和门户状态。']
                ]);
                trace(['surface','constraints','ended','NotAllowedError','NotReadableError'].includes(failure)
                    ? ({surface:'SURFACE',constraints:'CONSTRAINT',ended:'ENDED',NotAllowedError:'NOT_ALLOWED',NotReadableError:'NOT_READABLE'})[failure]:'NO_TRACK');
                report(reasons.get(failure) || issue);
                return false;
            }
            issue = '画面通道初始化失败，请重试。';
            const { port1, port2 } = new MessageChannelMain();
            page.postMessage('plus-source', null, [port1]);
            frame.postMessage('plus-port', { origin, type:'plus-display', id, constraints, target }, [port2]);
            request.live = { label, target, width:settings.width, height:settings.height, fps:settings.frameRate };
            trace('TRACK_LIVE');
            active = request;
            pending = undefined;
            return true;
        } catch {
            if (current()) {
                trace(request.window?'NO_TRACK':'PICKER_FAILED');
                report(issue);
            }
            return false;
        } finally {
            if (pending === request) stop();
        }
    });
    return { stop, arm, get busy() { return Boolean(armed || pending || active); }, get live() { return active?.live; } };
}

// Runs in the unprivileged Jitsi main frame, including for primary screen share.
function installDisplay() {
    const devices = navigator.mediaDevices;
    if (!devices || !window.MediaStreamTrackGenerator) return false;
    devices.getDisplayMedia = async () => {
        if (!navigator.userActivation.isActive) throw new DOMException('需要主动选屏', 'NotAllowedError');
        const id = crypto.randomUUID();
        let constraints, target;
        const port = await new Promise((resolve, reject) => {
            function receive(event) {
                if (event.source !== window || event.origin !== location.origin || event.data?.id !== id) return;
                if (event.data.type === 'plus-display' && event.ports.length) {
                    constraints = event.data.constraints;
                    target = event.data.target;
                    resolve(event.ports[0]);
                } else if (event.data.type === 'plus-denied') reject(new DOMException('未选择画面', 'NotAllowedError'));
                else return;
                window.removeEventListener('message', receive);
            }
            window.addEventListener('message', receive);
            window.postMessage({ type:'plus-pick', id }, location.origin);
        });
        const video = new MediaStreamTrackGenerator({ kind:'video' });
        if (target) {
            video.plusTarget = target;
            video.contentHint = target.hint || (target.fps < 15 ? 'detail' : 'motion');
        }
        const writer = video.writable.getWriter();
        let closed = false, applying;
        function ended(event) {
            if (event.source === window && event.origin === location.origin
                && event.data?.type === 'plus-ended' && event.data.id === id) close();
        }
        window.addEventListener('message',ended);
        // Chromium generators cannot apply device constraints. Relay Jitsi's
        // minimum-fps adjustment to the actual track, bounded by the preset.
        video.getConstraints = () => structuredClone(constraints);
        video.applyConstraints = async ({frameRate} = {}) => {
            const min = frameRate?.min;
            if (min === undefined) return;
            if (closed || applying || !Number.isFinite(min) || min < 0 || min > 60) throw Error('invalid frame rate');
            await new Promise((resolve,reject) => {
                applying = {resolve,reject};
                port.postMessage({type:'fps',min});
            });
        };
        function close() {
            if (closed) return;
            closed = true;
            port.postMessage('stop');
            port.close();
            writer.close().catch(() => {});
            window.removeEventListener('pagehide', close);
            window.removeEventListener('message',ended);
            applying?.reject(Error('capture ended'));
        }
        const stop = video.stop.bind(video);
        video.stop = () => { close(); stop(); };
        writer.closed.then(close, close);
        window.addEventListener('pagehide', close);
        port.onmessageerror = close;
        port.onmessage = async ({ data }) => {
            if (data?.type === 'constraints' && applying) {
                if (data.constraints) {
                    constraints = data.constraints;
                    applying.resolve();
                } else applying.reject(Error('unsupported frame rate'));
                applying = undefined;
                return;
            }
            if (!data?.bytes) return close();
            let frame;
            try {
                frame = new VideoFrame(data.bytes, { ...data.init, transfer:[data.bytes] });
                await writer.write(frame);
                if (video.readyState === 'live') port.postMessage('next');
                else close();
            } catch { close(); }
            finally { frame?.close(); }
        };
        port.postMessage('next');
        return new MediaStream([video]);
    };
    return true;
}
module.exports = { systemPicker, screens, broker, installDisplay };
