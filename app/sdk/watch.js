'use strict';

// Use the existing sandboxed viewer. A clone shares the original receiver
// and decoder. No audio, local tracks, room ids or permissions cross the port.
function watchWindow(changed) {
    const controls = new Map();
    let pending, active;
    function close() {
        const old = active;
        active = undefined;
        if (!old) return;
        old.reader.cancel().catch(()=>{});
        old.track.stop();
        old.port.postMessage('ended');
        old.port.close();
        changed();
    }
    function remove(el) {
        if (pending?.el===el) pending = undefined;
        if (active?.el===el) close();
        controls.get(el)?.remove();
        controls.delete(el);
    }
    function add(track,el) {
        if (track.getVideoType?.()!=='desktop' || !track.getTrack?.() || !window.MediaStreamTrackProcessor) return;
        const group = document.createElement('div');
        group.className = 'watchControls';
        controls.set(el,group);
        for (const floating of [false,true]) {
            const button = document.createElement('button');
            button.title = button.ariaLabel = button.textContent = floating?'悬浮观看':'独立窗口';
            button.onclick = async()=>{
                if (pending || el.hidden || remote.get(track)!==el) return;
                const id = crypto.randomUUID();
                pending = {id,el,raw:track.getTrack()};
                if (!await client.share('watch',{id,floating}).catch(()=>false) && pending?.id===id) {
                    pending = undefined;
                    notices.emit('device','无法打开观看窗口。');
                }
            };
            group.append(button);
        }
    }
    function refresh(el,box) {
        const controlsForView = controls.get(el);
        if (!controlsForView) return;
        if (box!==controlsForView.parentElement) box.insertBefore(controlsForView,box.lastChild);
        controlsForView.hidden = el.hidden;
    }
    client.view((action,data)=>{
        if (action==='detach' && data.id===pending?.id) pending.nonce=data.nonce;
        if (action==='endView') {
            if (active?.nonce===data) close();
            if (pending?.nonce===data) pending=undefined;
        }
        if (action==='visible' && active?.nonce===data.nonce) {
            active.visible=data.visible;
            changed();
        }
    });
    window.addEventListener('message',event=>{
        if (event.source!==window || event.origin!==location.origin || event.data?.type!=='plus-view') return;
        const [port] = event.ports;
        if (!port) return;
        if (!pending || pending.nonce!==event.data.id) { port.close(); return; }
        const view = pending;
        pending = undefined;
        close();
        let track;
        try {
            track = view.raw.clone();
            const reader = new MediaStreamTrackProcessor({track,maxBufferSize:1}).readable.getReader();
            active = Object.assign(view,{port,track,reader,visible:true});
            changed();
            const end = ()=>{ if (active===view) close(); };
            port.onmessageerror = end;
            port.addEventListener('close',end);
            track.onended = end;
            let busy = false;
            port.onmessage = async ({data})=>{
                if (data!=='next' || busy || active!==view) return end();
                busy = true;
                let frame;
                try {
                    frame = (await reader.read()).value;
                    if (!frame || active!==view) return end();
                    const {format,timestamp,displayWidth,displayHeight,visibleRect} = frame;
                    const bytes = new ArrayBuffer(frame.allocationSize());
                    const layout = await frame.copyTo(bytes);
                    if (active===view) port.postMessage({bytes,init:{format,timestamp,displayWidth,displayHeight,
                        codedWidth:visibleRect.width,codedHeight:visibleRect.height,layout}},[bytes]);
                } catch { end(); }
                finally { frame?.close(); busy=false; }
            };
        } catch { track?.stop(); port.close(); }
    });
    return {add,remove,refresh,close,shows:source=>active?.visible && active.el.dataset.source===source};
}
