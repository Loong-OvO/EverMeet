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
    function center() {
        viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth)/2;
        viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight)/2;
    }
    window.addEventListener('resize',center);
    function scale(value) {
        zoom = value === 0 ? 0 : Math.max(25,Math.min(400,value));
        $('fit').textContent = zoom ? zoom + '%' : '适应';
        $('minus').disabled = zoom === 25;
        $('plus').disabled = zoom === 400;
        canvas.style.width = zoom ? canvas.width * zoom / 100 + 'px' : '';
        canvas.style.height = zoom ? canvas.height * zoom / 100 + 'px' : '';
        center();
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
            if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
                canvas.width = frame.displayWidth;
                canvas.height = frame.displayHeight;
                scale(zoom);
            }
            ctx.drawImage(frame,0,0,canvas.width,canvas.height);
            clearTimeout(deadline);
            status.hidden = true;
            canvas.hidden = false;
            requestAnimationFrame(() => { if (!stopped) port.postMessage('next'); });
        } catch { fail(); }
        finally { frame?.close(); }
    };
    port.postMessage('next');
});
