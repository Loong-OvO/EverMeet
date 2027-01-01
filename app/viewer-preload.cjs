const { ipcRenderer } = require('electron');

exports.attach = ui => ipcRenderer.once('viewer-port', (event,info) => {
    const preview = typeof info==='object';
    const name = preview ? info.name : info;
    const en = preview && info.en;
    const [port] = event.ports;
    const canvas = document.querySelector('canvas');
    const ctx = canvas.getContext('2d',{alpha:false});
    const status = document.querySelector('p');
    if (preview) {
        document.title = name;
        canvas.setAttribute('aria-label',name);
        document.documentElement.lang = en?'en':'zh-CN';
        if (en) status.textContent = 'Waiting for preview';
    }
    ui.start(name,amount => amount ? step(amount) : scale(0),en);
    let zoom = 0, stopped = false;
    const viewport = canvas.parentElement;
    // At fit the canvas is letterboxed. At an explicit zoom it has the
    // frame's aspect ratio, so native scroll bounds are the exact pan limits.
    let grab;
    function release(event) {
        if (!grab || (event?.pointerId !== undefined && event.pointerId !== grab.id)) return;
        const {id} = grab;
        grab = undefined;
        canvas.classList.remove('grabbing');
        if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    }
    function bounds(center) {
        release();
        const x = Math.max(0,viewport.scrollWidth - viewport.clientWidth);
        const y = Math.max(0,viewport.scrollHeight - viewport.clientHeight);
        canvas.classList.toggle('pannable',Boolean(zoom && (x || y)));
        viewport.scrollLeft = center ? x/2 : Math.min(x,viewport.scrollLeft);
        viewport.scrollTop = center ? y/2 : Math.min(y,viewport.scrollTop);
    }
    const resize = new ResizeObserver(()=>bounds(!zoom));
    resize.observe(viewport);
    canvas.addEventListener('pointerdown',event=>{
        if (grab || !event.isPrimary || event.button!==0 || !canvas.classList.contains('pannable')) return;
        canvas.setPointerCapture(event.pointerId);
        grab = {id:event.pointerId,x:event.clientX,y:event.clientY};
        canvas.classList.add('grabbing');
    });
    canvas.addEventListener('pointermove',event=>{
        if (grab?.id!==event.pointerId) return;
        if (!(event.buttons & 1)) return release(event);
        viewport.scrollBy(grab.x-event.clientX,grab.y-event.clientY);
        grab.x=event.clientX;
        grab.y=event.clientY;
    });
    for (const type of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(type,release);
    window.addEventListener('blur',release);
    function scale(value, anchor) {
        zoom = value === 0 ? 0 : Math.max(25,Math.min(400,value));
        ui.zoom(zoom);
        canvas.style.width = zoom ? canvas.width * zoom / 100 + 'px' : '';
        canvas.style.height = zoom ? canvas.height * zoom / 100 + 'px' : '';
        bounds(!anchor);
        if (anchor) {
            const rect = canvas.getBoundingClientRect();
            viewport.scrollBy(rect.left + anchor.u * rect.width - anchor.x,
                rect.top + anchor.v * rect.height - anchor.y);
        }
    }
    canvas.addEventListener('wheel',event=>{
        if (stopped || canvas.hidden || !event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
        const rect = canvas.getBoundingClientRect();
        // object-fit: contain centers the decoded frame inside the fit canvas.
        const ratio = Math.min(rect.width/canvas.width,rect.height/canvas.height);
        const width = canvas.width*ratio, height = canvas.height*ratio;
        const {clientX:x,clientY:y} = event;
        const u = (x - rect.left - (rect.width-width)/2)/width;
        const v = (y - rect.top - (rect.height-height)/2)/height;
        if (u<0 || u>1 || v<0 || v>1) return;
        const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
            : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? viewport.clientHeight : 1;
        const pixels = event.deltaY*unit;
        if (!Number.isFinite(pixels) || !pixels) return;
        event.preventDefault();
        const current = zoom || ratio*100;
        if (pixels < 0 ? current >= 400 : current <= 25) return;
        // Retain sub-percent trackpad steps. Pointer, layout and scroll use CSS pixels.
        scale(Math.max(25,current * 2 ** (-pixels/400)),{x,y,u,v});
    },{passive:false});
    function step(amount) {
        const current = zoom || Math.min(canvas.clientWidth/canvas.width,canvas.clientHeight/canvas.height)*100;
        scale(Math.max(25, Math.round(current/25)*25 + amount));
    }
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') window.close();
    });
    let deadline = setTimeout(fail,12000);
    function stop() {
        if (stopped) return;
        stopped = true;
        if (preview) canvas.width = 0;
        release();
        resize.disconnect();
        clearTimeout(deadline);
        port.postMessage('stop');
        port.close();
    }
    function fail() {
        stop();
        if (preview) return window.close();
        canvas.hidden = true;
        status.hidden = false;
        status.textContent = '无法接收画面，请关闭窗口后重试。';
    }
    window.addEventListener('pagehide',stop,{once:true});
    port.onmessageerror = fail;
    port.addEventListener('close',() => { if (!stopped) window.close(); });
    port.onmessage = ({data}) => {
        if (stopped) return;
        if (data === 'ended') {
            stop();
            return window.close();
        }
        if (preview && data==='resumed') {
            clearTimeout(deadline);
            deadline = setTimeout(fail,12000);
            return;
        }
        if (preview && data==='paused') {
            clearTimeout(deadline);
            ctx.clearRect(0,0,canvas.width,canvas.height);
            return;
        }
        let frame;
        try {
            const {bytes,init} = data;
            if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > 64*1024*1024
                || ![init.codedWidth,init.codedHeight,init.displayWidth,init.displayHeight]
                    .every(n => Number.isInteger(n) && n > 0 && n <= 8192)
                || init.displayWidth*init.displayHeight > 16777216) return fail();
            frame = new VideoFrame(bytes,{...init,transfer:[bytes]});
            if (canvas.hidden || canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
                canvas.width = frame.displayWidth;
                canvas.height = frame.displayHeight;
                canvas.hidden = false;
                status.hidden = true;
                scale(zoom);
            }
            ctx.drawImage(frame,0,0,canvas.width,canvas.height);
            clearTimeout(deadline);
            if (preview) deadline = setTimeout(fail,12000);
            requestAnimationFrame(() => { if (!stopped) port.postMessage('next'); });
        } catch { fail(); }
        finally { frame?.close(); }
    };
    port.postMessage('next');
});
