'use strict';

// Served in helpers.js in the SDK frame. Only an observed outbound desktop
// sender is eligible. A new share or peer connection requires a fresh click.
module.exports = function selfView(button,client,current) {
    let source, view, requested;
    function live() {
        try { return sending(); } catch { return false; }
    }
    function sending() {
        if (!source || current()!==source.share) return false;
        const {share,pc,raw} = source;
        if (!share.published || raw!==share.video || !raw.enabled || raw.muted || raw.readyState!=='live'
            || share.room.getActivePeerConnection()?.peerconnection!==pc || pc.connectionState!=='connected') return false;
        return pc.getTransceivers().some(t=>t.sender.track===raw && ['sendrecv','sendonly'].includes(t.currentDirection)
            && t.sender.getParameters().encodings?.some(e=>e.active!==false));
    }
    function pause() {
        if (!view?.pipe) return;
        const {reader,clone} = view.pipe;
        view.pipe = undefined;
        reader?.cancel().catch(()=>{});
        clone.stop();
    }
    function close() {
        pause();
        const old = view;
        view = undefined;
        old?.port?.postMessage('ended');
        old?.port?.close();
    }
    function clear() {
        close();
        source?.pc.removeEventListener('connectionstatechange',check);
        source?.raw.removeEventListener('ended',clear);
        source?.raw.removeEventListener('mute',clear);
        requested = source = undefined;
        button.hidden = true;
    }
    function check() {
        if (!live()) clear();
    }
    function update(share,pc,active) {
        if (source && (source.pc!==pc || source.raw!==share.video || source.share!==share)) clear();
        if (!active || !pc || !share.video || !window.MediaStreamTrackProcessor) return clear();
        if (!source) {
            source = {share,pc,raw:share.video};
            pc.addEventListener('connectionstatechange',check);
            source.raw.addEventListener('ended',clear);
            source.raw.addEventListener('mute',clear);
        }
        if (!live()) return clear();
        button.hidden = false;
    }
    button.onclick = async event=>{
        if (!event.isTrusted || !live()) return;
        const clicked = requested = source;
        const en = document.documentElement.lang==='en';
        const ok = await client.share('selfView',{id:source.share.id,en}).catch(()=>false);
        if (!ok && clicked===source) {
            requested = undefined;
            document.getElementById('shareError').textContent = en?'Could not open preview.':'无法打开预览窗口。';
        }
    };

    // One outstanding pull. Cancelling a read on hide drops the clone, not
    // the published track. Resume the same request with a fresh clone.
    async function pull(session) {
        if (!session.visible || !session.wanted || session.busy) return;
        if (!live()) return clear();
        session.busy = true;
        let frame, pipe;
        try {
            if (!session.pipe) {
                const clone = source.raw.clone();
                session.pipe = {clone};
                session.pipe.reader = new MediaStreamTrackProcessor({track:clone,maxBufferSize:1}).readable.getReader();
            }
            pipe = session.pipe;
            frame = (await pipe.reader.read()).value;
            if (view!==session || session.pipe!==pipe) return;
            const {format,timestamp,displayWidth,displayHeight,visibleRect} = frame;
            const bytes = new ArrayBuffer(frame.allocationSize());
            const layout = await frame.copyTo(bytes);
            if (view!==session || session.pipe!==pipe) return;
            if (!live()) return clear();
            session.wanted = false;
            session.port.postMessage({bytes,init:{format,timestamp,displayWidth,displayHeight,
                codedWidth:visibleRect.width,codedHeight:visibleRect.height,layout}},[bytes]);
        } catch {
            if (view===session && (!pipe || session.pipe===pipe)) close();
        } finally {
            frame?.close();
            session.busy = false;
            if (view===session && session.wanted && session.visible) void pull(session);
        }
    }
    client.view((action,data)=>{
        if (action==='self-detach' && requested && requested===source && data.id===source.share.id && live()) {
            requested = undefined;
            close();
            view = {nonce:data.nonce,visible:false};
        }
        if (action==='self-endView' && data===view?.nonce) close();
        if (action==='self-visible' && view && data.nonce===view.nonce) {
            view.visible = data.visible;
            if (view.visible) {
                view.port?.postMessage('resumed');
                void pull(view);
            }
            else {
                pause();
                view.port?.postMessage('paused');
            }
        }
    });
    function receive(event) {
        if (event.source!==window || event.origin!==location.origin || event.data?.type!=='plus-self') return;
        const [port] = event.ports;
        const session = view;
        if (!port) return;
        if (!session || session.port || session.nonce!==event.data.id || !live()) return port.close();
        session.port = port;
        if (!session.visible) port.postMessage('paused');
        const end = ()=>{ if (session===view) close(); };
        port.onmessageerror = end;
        port.addEventListener('close',end);
        port.onmessage = ({data})=>{
            if (view!==session) return;
            if (data!=='next' || session.wanted) return end();
            session.wanted = true;
            void pull(session);
        };
    }
    window.addEventListener('message',receive);
    return {update,clear,dispose(){
        clear();
        window.removeEventListener('message',receive);
        button.onclick = null;
    }};
};
