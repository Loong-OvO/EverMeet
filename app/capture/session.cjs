const { randomUUID } = require('node:crypto');
const { preset } = require('../control.cjs');
const { address, sameOrigin } = require('../policy.cjs');
const { capability, capture } = require('./audio.cjs');

function profile(options = {}) {
    const { video = true, systemAudio = false } = options;
    const quality = preset(options);
    if (typeof video !== 'boolean' || typeof systemAudio !== 'boolean'
        || (!video && !systemAudio) || (quality.tone && systemAudio)) throw Error('invalid capture mode');
    return { ...quality, video, systemAudio };
}

function guestAddress(target, options, adapter) {
    const initial = address(target,true);
    const hasAudio = options.systemAudio === true || options.tone === true;
    const url = new URL(adapter ? adapter(initial,options,hasAudio) : initial);
    // LJM startSilent disables RTP in both directions. Older bridges do not
    // supply the navigation helper, so mirror its fragment handling here.
    const params = new URLSearchParams(url.hash.slice(1));
    if (!adapter) {
        if (hasAudio) params.delete('config.startSilent');
        params.set('config.desktopSharingFrameRate',JSON.stringify({max:options.fps}));
        url.hash = params.toString().replaceAll('+','%20');
    }
    const muted = ['disableInitialGUM','startWithAudioMuted','startWithVideoMuted'];
    if (url.href.split('#')[0] !== new URL(initial).href.split('#')[0]
        || muted.some(key => params.getAll('config.' + key).join() !== 'true')
        || (hasAudio ? params.has('config.startSilent') : params.getAll('config.startSilent').join() !== 'true')) {
        throw Error('invalid guest address');
    }
    return url.href;
}

function label(options) {
    if (options.tone) return '整屏和诊断音';
    if (!options.video) return '仅系统声音';
    return options.systemAudio ? '整屏和系统声音' : '仅整屏';
}

// The host knows what it is capturing. Only the meeting bridge knows
// negotiated sender state. Missing observations must stay unknown.
function guestMedia(remote, live, video, audio) {
    const result = { shareCapturing:video, shareAudio:audio };
    if (Number.isFinite(remote.guestGain)) result.guestGain = remote.guestGain;
    else if (Number.isFinite(live.volume)) result.guestGain = live.volume;
    for (const key of ['shareGainAvailable','shareAudioBlocked','shareAudioSender','screenSender','frameRateConfigured']) {
        if (typeof remote[key] === 'boolean') result[key] = remote[key];
    }
    if (Number.isInteger(remote.requestedFps)) result.requestedFps = remote.requestedFps;
    if (result.shareAudioBlocked) {
        result.shareGainAvailable = false;
        result.shareAudioSender = false;
    }
    return result;
}

function systemSession({ wc, win, origin, valid, failed }, electron = require('electron'), open = capture) {
    const { app, dialog, MessageChannelMain } = electron;
    const frame = wc.mainFrame;
    const abort = new AbortController();
    const { signal } = abort;
    let port, release, deadline, awaiting = 0, live = false;
    const current = () => !signal.aborted && !wc.isDestroyed() && frame === wc.mainFrame
        && sameOrigin(frame.url,origin) && valid();
    function stop() {
        if (signal.aborted) return;
        abort.abort();
        clearTimeout(deadline);
        release?.();
        port?.close();
    }
    function fail(message) {
        if (signal.aborted) return;
        stop();
        failed(message);
    }
    async function authorize() {
        const info = capability();
        if (!info.available) return fail(info.reason);
        const { response } = await dialog.showMessageBox(win, {
            message:origin + ' 请求共享系统声音',
            detail:info.scope + '\n麦克风和摄像头不受影响。取消将关闭本次共享访客。',
            buttons:['取消','允许本次共享'],defaultId:0,cancelId:0,signal
        });
        if (response !== 1 || !current()) return fail('已取消系统声音共享。');
        deadline = setTimeout(() => fail('系统声音初始化超时，已停止共享。'),15000);
        const id = randomUUID();
        if (!await frame.executeJavaScript("window.plusShare('system'," + JSON.stringify(id) + ")",true)
            || !current()) return fail('会议无法发布独立音轨，已停止共享。');
        const channel = new MessageChannelMain();
        port = channel.port1;
        port.on('close', () => fail('系统声音连接已断开。'));
        port.on('message', ({data}) => {
            if (data !== 'ok' || awaiting < 1) return fail('共享音轨已停止或设备已更改。');
            awaiting--;
            live = true;
            clearTimeout(deadline);
        });
        port.start();
        frame.postMessage('plus-port',{ origin, type:'plus-pcm', id },[channel.port2]);
        release = open({
            temporary:app.getPath('temp'),
            excluded:() => app.getAppMetrics().map(item => item.pid),
            error:fail,
            send(samples) {
                if (!current() || awaiting >= 20) return fail('共享身份已失效或音轨无响应，已停止共享。');
                awaiting++;
                port.postMessage(samples);
            }
        });
        if (signal.aborted) release();
    }
    authorize().catch(() => fail('会议无法接收独立系统音轨，已停止共享。'));
    return { stop, get live() { return live && !signal.aborted; } };
}
module.exports = { profile, label, guestAddress, guestMedia, systemSession };
