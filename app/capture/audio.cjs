const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pipewire } = require('./pipewire.cjs');

const helper = path.join(process.resourcesPath && !process.defaultApp
    ? process.resourcesPath : path.resolve(__dirname,'../../out'), 'native','PlusLoopback.exe');
const windowsScope = '共享所有输出设备的系统声音，排除本客户端整个进程树。其他程序的声音和通知也会发送。';
const linuxScope = '声音不限于所选窗口。仅共享当前可验证的原生 PipeWire 立体声，排除本客户端、代理和混音输出。新增来源需重新授权。';

function capability(platform = process.platform, release = os.release(), exists = fs.existsSync) {
    if (platform === 'darwin') {
        return {available:false, reason:'macOS 暂时无法验证本机回声隔离，仅可共享画面。'};
    }
    if (platform === 'win32') {
        if (!(Number(release.split('.')[2]) >= 20348) || process.arch !== 'x64' || !exists(helper)) {
            return { available:false, reason:'需要 Windows x64 内部版本 20348 以上及配套的声音采集组件。' };
        }
        return { available:true, scope:windowsScope };
    }
    if (platform === 'linux' && !exists('/usr/bin/pw-cat')) {
        return {available:false,reason:'未找到 PipeWire 的 pw-cat，无法验证系统声音。'};
    }
    if (platform === 'linux' && !exists('/usr/bin/pw-dump')) {
        return {available:false,reason:'未找到 PipeWire 的 pw-dump，无法验证系统声音。'};
    }
    if (platform === 'linux' && ['/usr/bin/pw-dump','/usr/bin/pw-cat','/proc/self/stat'].every(p => exists(p))) {
        return { available:true, scope:linuxScope };
    }
    return { available:false, reason:'无法验证播放进程。需要本机 PipeWire、pw-dump 和 pw-cat。' };
}

function windows({ launch, input, ready, fail, trace=()=>{} }) {
    const build=Number(os.release().split('.')[2]);
    if(process.platform==='win32' && Number.isInteger(build))trace('NATIVE','Windows build='+build+' arch=x64 exclude=tree');
    const child = launch(helper, [String(process.pid)], { cwd:path.dirname(helper) });
    let line='',discard=false;
    child.stderr?.on('data',chunk=>{
        for(const byte of chunk){
            if(byte===10){
                const message=!discard && require('../diagnostics/messages.cjs').detail('helper',line.replace(/\r$/,''));
                if(message)trace(message.includes('HRESULT')?'NATIVE_ERROR':'NATIVE',message);
                line='';discard=false;
            } else if(line.length>=96 || byte>127)discard=true;
            else if(!discard)line+=String.fromCharCode(byte);
        }
    });
    child.stderr?.once('error',()=>trace('NATIVE_ERROR','helper stderr error'));
    const header = Buffer.from('PLUS-S16LE-48000-2\n');
    let pending = Buffer.alloc(0);
    const receive = input();
    child.stdout.on('data', data => {
        if (!pending) return receive(data);
        pending = Buffer.concat([pending,data]);
        if (pending.length < header.length) return;
        if (!pending.subarray(0,header.length).equals(header)) {
            trace('PROTOCOL_ERROR');
            return fail('Windows 音频格式未确认。');
        }
        trace('NATIVE','helper handshake S16LE 48000 stereo');
        ready();
        receive(pending.subarray(header.length));
        pending = undefined;
    });
}

// All backends deliver 48 kHz interleaved S16LE. Hold a short bounded queue
// per input so graph changes can revoke a tap before buffered samples leave.
function capture({ send, error, excluded, choose, mode, en, trace=()=>{}, backend = process.platform === 'win32' ? windows : pipewire }) {
    const abort = new AbortController();
    const { signal } = abort;
    const children = [], queues = [];
    const size = 960*4;
    // Poll faster than the packet duration. Pace against the source clock,
    // so scheduler drift cannot accumulate into an ever longer audio delay.
    let waiting = false, verified = false, sent = false, last = performance.now();
    const interval = setInterval(pump,10);
    function stop() {
        if (signal.aborted) return;
        abort.abort();
        clearInterval(interval);
        for (const child of children) if (child.exitCode === null) child.kill('SIGKILL');
        queues.length = 0;
    }
    function fail(reason) {
        if (signal.aborted) return;
        stop();
        error(reason);
    }
    function launch(command,args,options = {}) {
        // AppRun prepends bundled libraries for Electron. The host's
        // PipeWire clients must resolve their own ABI and native SPA plug-ins.
        const env = {...process.env};
        if (process.platform==='linux' && env.APPIMAGE) {
            delete env.LD_LIBRARY_PATH;
        }
        const child = spawn(command,args,{ ...options,env, stdio:['pipe','pipe',command===helper?'pipe':'ignore'], windowsHide:true });
        children.push(child);
        const lost = () => fail(process.platform === 'win32'
            ? 'Windows 进程排除不可用或服务已中断，系统声音已停发。'
            : 'PipeWire 连接已中断，系统声音已停发。');
        child.once('spawn',()=>trace('HELPER_STARTED'));
        child.once('error',()=>{ trace('HELPER_FAILED'); lost(); });
        const transport = message=>{
            if(command===helper&&!signal.aborted)trace('NATIVE_ERROR','helper '+message);
            lost();
        };
        child.once('exit',lost);
        child.stdout.once('error',()=>transport('stdout error'));
        child.stdout.once('end',()=>transport('stdout closed'));
        // Pipe close and process exit may be delivered in either order.
        if(command===helper)child.once('close',code=>{
            if(Number.isInteger(code))trace(code?'NATIVE_ERROR':'NATIVE','helper exit='+code);
        });
        return child;
    }
    function input(stream) {
        const queue = { data:Buffer.alloc(0) };
        queues.push(queue);
        function receive(chunk) {
            if (!verified || signal.aborted) return;
            queue.data = Buffer.concat([queue.data,chunk]);
            if (queue.data.length > size*15) queue.data = queue.data.subarray(Math.floor((queue.data.length-size*6)/4)*4);
        }
        stream?.on('data',receive);
        return receive;
    }
    function pump() {
        if (waiting) return;
        if (performance.now()-last > (sent ? 2000 : 10000)) {
            if (backend===windows) trace('NATIVE_ERROR','helper PCM timeout');
            return fail('未收到可验证的立体声数据，已停止共享。');
        }
        if (!verified || !queues.length || queues.some(q => q.data.length < size*4)) return;
        const frame = new Int16Array(size/2);
        for (let i=0; i<frame.length; i++) {
            let sample = 0;
            for (const q of queues) sample += q.data.readInt16LE(i*2);
            frame[i] = Math.min(32767,Math.max(-32768,sample));
        }
        for (const q of queues) q.data = q.data.subarray(size);
        last = performance.now();
        sent = true;
        try { send(frame); } catch { fail('共享音轨已断开。'); }
    }
    try {
        backend({ launch, input, trace, en, ready:type => { mode?.(type); verified = true; }, fail, excluded, signal,
            choose:choose && (async outputs=>{
                waiting=true;
                try { return await choose(outputs); }
                finally { waiting=false; last=performance.now(); }
            }) });
    } catch { fail('无法启动隔离采集，请检查本机音频服务。'); }
    return stop;
}
module.exports = { capability, capture, windows, helper };
