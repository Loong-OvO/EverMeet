// Only the hidden local document has display-capture permission. Transfer frames
// directly between renderers, with at most one frame awaiting acknowledgement.
const { contextBridge, ipcRenderer } = require('electron');

let track, reader, port, timer, stopped = false;
let limits = {};
function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    track?.stop();
    reader?.cancel().catch(() => {});
    port?.postMessage('ended');
    port?.close();
    ipcRenderer.send('plus-ended');
}

contextBridge.exposeInMainWorld('start', async (profile,portal) => {
    let stream;
    try { stream = await navigator.mediaDevices.getDisplayMedia({
        video:portal ? true : { displaySurface:'monitor' }, audio:false, systemAudio:'exclude', surfaceSwitching:'exclude'
    }); } catch (err) {
        return {failure:['NotReadableError','NotAllowedError'].includes(err?.name)?err.name:'request'};
    }
    const fail = failure => {
        stream.getTracks().forEach(t=>t.stop());
        return {failure};
    };
    [track] = stream.getVideoTracks();
    if (!track || track.readyState!=='live') return fail('ended');
    if (stream.getTracks().length!==1 || (!portal && track.getSettings().displaySurface!=='monitor')) {
        return fail('surface');
    }
    console.debug('Display source selected');
    track.onended = stop;
    if (profile) {
        const { width, height, fps } = profile;
        limits = {
            width:{ ideal:width, max:width }, height:{ ideal:height, max:height }, frameRate:{ ideal:fps, max:fps }
        };
        try { await track.applyConstraints(limits); }
        catch { return fail('constraints'); }
    }
    if (track.readyState!=='live') return fail('ended');
    reader = new MediaStreamTrackProcessor({ track, maxBufferSize:1 }).readable.getReader();
    timer = setTimeout(stop, 5000);
    return { settings:track.getSettings(), constraints:track.getConstraints() };
});

ipcRenderer.once('plus-source', event => {
    [port] = event.ports;
    let reading = false, applying = false;
    port.onmessage = async ({ data }) => {
        if (data?.type === 'fps') {
            if (applying || !Number.isFinite(data.min) || data.min < 0 || data.min > 60) return stop();
            applying = true;
            try {
                const frameRate = { ...limits.frameRate, min:Math.min(data.min,limits.frameRate?.max ?? 60) };
                await track.applyConstraints({ ...limits, frameRate });
                port.postMessage({type:'constraints', constraints:track.getConstraints()});
            } catch { port.postMessage({type:'constraints'}); }
            finally { applying = false; }
            return;
        }
        if (data !== 'next' || reading) return stop();
        clearTimeout(timer);
        reading = true;
        try {
            const { value, done } = await reader.read();
            if (done) return stop();
            // A VideoFrame cannot cross agent clusters. Transfer only its
            // visible pixels, without sending desktop data through Node.
            try {
                const { format, timestamp, visibleRect, displayWidth, displayHeight } = value;
                const bytes = new ArrayBuffer(value.allocationSize());
                const layout = await value.copyTo(bytes);
                port.postMessage({ bytes, init:{ format, timestamp, layout, displayWidth, displayHeight,
                    codedWidth:visibleRect.width, codedHeight:visibleRect.height } }, [bytes]);
            } finally { value.close(); }
            timer = setTimeout(stop, 5000);
        } catch { stop(); }
        finally { reading = false; }
    };
    port.onmessageerror = stop;
    port.start();
});
