const { randomUUID } = require('node:crypto');
const shareAudio = require('../share-audio.js');
const { preset } = require('../control.cjs');
const { address, sameOrigin } = require('../policy.cjs');
const { capability, capture } = require('./audio.cjs');

function profile(options = {}) {
    const { video = true, systemAudio = false } = options;
    const quality = preset(options);
    if (options.independent !== undefined && typeof options.independent !== 'boolean') throw Error('invalid sharing mode');
    if (options.independent === false && (!video || systemAudio || quality.tone)) throw Error('screen only');
    if (typeof video !== 'boolean' || typeof systemAudio !== 'boolean'
        || (!video && !systemAudio) || (quality.tone && systemAudio)) throw Error('invalid capture mode');
    return { ...quality, video, systemAudio, ...(systemAudio ? {audio:shareAudio.target(options.sound)} : {}) };
}

function guestAddress(target, options, adapter = require('../bridge.cjs').guestAddress) {
    const initial = address(target,true);
    const hasAudio = options.systemAudio === true || options.tone === true;
    const url = new URL(adapter(initial,options,hasAudio));
    const params = new URLSearchParams(url.hash.slice(1));
    const muted = ['disableInitialGUM','startWithAudioMuted','startWithVideoMuted'];
    if (url.href.split('#')[0] !== new URL(initial).href.split('#')[0]
        || muted.some(key => params.getAll('config.' + key).join() !== 'true')
        || (hasAudio ? params.has('config.startSilent') : params.getAll('config.startSilent').join() !== 'true')) {
        throw Error('invalid guest address');
    }
    return url.href;
}

function label(options) {
    if (options.tone) return '画面和诊断音';
    if (!options.video) return '仅系统声音';
    return options.systemAudio ? '画面和系统声音' : '仅画面';
}

// The host knows what it is capturing. Only the meeting bridge knows
// negotiated sender state. Missing observations must stay unknown.
function guestMedia(remote, live, video, audio) {
    const result = { shareCapturing:video, shareAudio:audio };
    if (Number.isFinite(remote.guestGain)) result.guestGain = remote.guestGain;
    else if (Number.isFinite(live.volume)) result.guestGain = live.volume;
    for (const key of ['shareGainAvailable','shareAudioBlocked','shareAudioSender','screenSender','frameRateConfigured','bitrateConfigured']) {
        if (typeof remote[key] === 'boolean') result[key] = remote[key];
    }
    if (Number.isInteger(remote.requestedFps)) result.requestedFps = remote.requestedFps;
    if (audio && !result.shareAudioBlocked && result.shareAudioSender === true && live.output) {
        const { stereo, cap, kbps, peerLimit } = live.output;
        const output = result.audioOutput = {};
        if (typeof stereo === 'boolean') output.stereo = stereo;
        if (Number.isSafeInteger(cap) && cap > 0) output.cap = cap;
        if (Number.isSafeInteger(peerLimit) && peerLimit >= 6000 && peerLimit <= 510000) output.peerLimit = peerLimit;
        if (Number.isSafeInteger(kbps) && kbps >= 0) output.kbps = kbps;
    }
    if (result.shareAudioBlocked) {
        result.shareGainAvailable = false;
        result.shareAudioSender = false;
    }
    return result;
}

function systemSession({ wc, win, origin, site=origin, channelId, valid, failed, linux, trace=()=>{} }, electron = require('electron'), open = capture) {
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
        const en=linux?.en;
        const consent=linux && process.platform==='linux';
        const { response } = await dialog.showMessageBox(win, {
            message:site + (en?' requests system audio':' 请求共享系统声音'),
            detail:consent ? (en?'Share playback apps across windows, excluding EverMeet. Compatibility mode and mixed output require additional approval. Cancelling keeps any selected video.':
                '跨窗口共享应用播放，排除 EverMeet。兼容播放和设备混音需另行确认。取消后保留已选画面，纯声音共享将取消。') : info.scope + '\n麦克风和摄像头不受影响。取消后仅保留已选画面，纯声音共享将取消。',
            buttons:en?['Cancel','Allow once']:['取消','允许本次共享'],defaultId:0,cancelId:0,signal
        });
        if (response !== 1 || !current()) {
            trace('CANCEL');
            return fail(en?'System audio sharing cancelled.':'已取消系统声音共享。');
        }
        trace('CONSENT');
        deadline = setTimeout(() => fail('系统声音初始化超时，已停止共享。'),15000);
        const id = channelId || randomUUID();
        if (!channelId && !await frame.executeJavaScript("window.plusShare('system'," + JSON.stringify(id) + ")",true)
            || !current()) return fail('会议无法发送共享声音，已停止共享。');
        const channel = new MessageChannelMain();
        port = channel.port1;
        port.on('close', () => fail('系统声音连接已断开。'));
        port.on('message', ({data}) => {
            if (data !== 'ok' || awaiting < 1) return fail('共享音轨已停止或设备已更改。');
            awaiting--;
            if (!live) trace('PCM_LIVE');
            live = true;
            clearTimeout(deadline);
        });
        port.start();
        frame.postMessage('plus-port',{ origin, type:'plus-pcm', id },[channel.port2]);
        release = open({
            excluded:() => app.getAppMetrics().map(item => item.pid),
            trace,error:fail,en,
            mode:linux?.mode,
            choose:consent ? async outputs=>{
                if (!current()) return false;
                clearTimeout(deadline);
                const result=await require('./consent.cjs').consent({parent:win,signal,current,outputs,video:linux.video,en});
                if (!current()) return false;
                if (!result) trace('CANCEL');
                deadline=setTimeout(()=>fail(en?'System audio timed out.':'系统声音初始化超时。'),15000);
                return result;
            } : undefined,
            send(samples) {
                if (!current() || awaiting >= 20) return fail('共享身份失效或声音无响应，已停止共享。');
                awaiting++;
                port.postMessage(samples);
            }
        });
        if (signal.aborted) release();
    }
    authorize().catch(() => fail('会议无法接收系统声音，已停止共享。'));
    return { stop, get live() { return live && !signal.aborted; } };
}
module.exports = { profile, label, guestAddress, guestMedia, systemSession };
