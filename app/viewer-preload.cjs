const { ipcRenderer } = require('electron');

ipcRenderer.once('viewer-port', (event,name) => {
    const [port] = event.ports;
    const $ = id => document.getElementById(id);
    const canvas = document.querySelector('canvas');
    const ctx = canvas.getContext('2d',{alpha:false});
    const status = document.querySelector('p');
    $('name').textContent = $('name').title = name;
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
    function scale(value) {
        zoom = value === 0 ? 0 : Math.max(25,Math.min(400,value));
        $('fit').textContent = zoom ? zoom + '%' : '适应';
        $('minus').disabled = zoom === 25;
        $('plus').disabled = zoom === 400;
        canvas.style.width = zoom ? canvas.width * zoom / 100 + 'px' : '';
        canvas.style.height = zoom ? canvas.height * zoom / 100 + 'px' : '';
        bounds(true);
    }
    function step(amount) {
        const current = zoom || Math.min(canvas.clientWidth/canvas.width,canvas.clientHeight/canvas.height)*100;
        scale(Math.max(25, Math.round(current/25)*25 + amount));
    }
    $('minus').onclick = () => step(-25);
    $('plus').onclick = () => step(25);
    $('fit').onclick = () => scale(0);
    $('close').onclick = () => window.close();
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') window.close();
    });
    const deadline = setTimeout(fail,12000);
    function stop() {
        if (stopped) return;
        stopped = true;
        release();
        resize.disconnect();
        clearTimeout(deadline);
        port.postMessage('stop');
        port.close();
    }
    function fail() {
        stop();
        canvas.hidden = true;
        status.hidden = false;
        status.textContent = '无法接收画面，请关闭窗口后重试。';
    }
    window.addEventListener('pagehide',stop,{once:true});
    port.onmessageerror = fail;
    port.addEventListener('close',() => { if (!stopped) window.close(); });
    port.onmessage = ({data}) => {
        if (stopped) return;
        if (data === 'ended') return window.close();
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
            requestAnimationFrame(() => { if (!stopped) port.postMessage('next'); });
        } catch { fail(); }
        finally { frame?.close(); }
    };
    port.postMessage('next');
});
