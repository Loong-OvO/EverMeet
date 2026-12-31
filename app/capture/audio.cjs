const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pipewire } = require('./pipewire.cjs');

const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32','WindowsPowerShell','v1.0','powershell.exe');
const windowsScope = '共享所有输出设备的系统声音，排除本客户端整个进程树。其他程序的声音和通知也会发送。';
const linuxScope = '共享此刻正在播放、可验证的原生 PipeWire 立体声流。排除本客户端全部窗口、代理和混音输出。新增声音需重新授权。';

function capability(platform = process.platform, release = os.release(), exists = fs.existsSync) {
    if (platform === 'win32') {
        if (!(Number(release.split('.')[2]) >= 20348) || process.arch !== 'x64' || !exists(powershell)) {
            return { available:false, reason:'进程排除需要 Windows x64 20348 或更新版本及系统 PowerShell。' };
        }
        return { available:true, scope:windowsScope };
    }
    if (platform === 'linux' && ['/usr/bin/pw-dump','/usr/bin/pw-cat','/proc/self/stat'].every(p => exists(p))) {
        return { available:true, scope:linuxScope };
    }
    return { available:false, reason:'无法验证播放进程。需要本机 PipeWire、pw-dump 和 pw-cat。' };
}

function windows({ launch, input, ready, fail, temporary }) {
    const dir = fs.mkdtempSync(path.join(temporary, 'plus-wasapi-'));
    const command = "$ErrorActionPreference='Stop'; Add-Type -TypeDefinition ([Console]::In.ReadToEnd()); "
        + '[PlusLoopback]::Capture(' + process.pid + ')';
    const child = launch(powershell, ['-NoProfile','-NonInteractive','-Mta','-Command',command],
        { cwd:dir, env:{ ...process.env, TEMP:dir, TMP:dir } });
    child.once('close', () => fs.rm(dir, { recursive:true, force:true }, () => {}));
    child.stdin.on('error', () => fail('无法启动 Windows 进程排除。'));
    child.stdin.end(fs.readFileSync(path.join(__dirname,'windows.cs')));
    const header = Buffer.from('PLUS-S16LE-48000-2\n');
    let pending = Buffer.alloc(0);
    const receive = input();
    child.stdout.on('data', data => {
        if (!pending) return receive(data);
        pending = Buffer.concat([pending,data]);
        if (pending.length < header.length) return;
        if (!pending.subarray(0,header.length).equals(header)) return fail('Windows 音频格式未确认。');
        ready();
        receive(pending.subarray(header.length));
        pending = undefined;
    });
}

// All backends deliver 48 kHz interleaved S16LE. Hold a short bounded queue
// per input so graph changes can revoke a tap before buffered samples leave.
function capture({ send, error, excluded, temporary, backend = process.platform === 'win32' ? windows : pipewire }) {
    const abort = new AbortController();
    const { signal } = abort;
    const children = [], queues = [];
    const size = 960*4;
    // Poll faster than the packet duration. Pace against the source clock,
    // so scheduler drift cannot accumulate into an ever longer audio delay.
    let verified = false, sent = false, last = performance.now();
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
        const child = spawn(command,args,{ ...options, stdio:['pipe','pipe','ignore'], windowsHide:true });
        children.push(child);
        const lost = () => fail(process.platform === 'win32'
            ? 'Windows 进程排除不可用或服务已中断，系统声音已停发。'
            : 'PipeWire 连接已中断，系统声音已停发。');
        child.once('error',lost);
        child.once('exit',lost);
        child.stdout.once('error',lost);
        child.stdout.once('end',lost);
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
        if (performance.now()-last > (sent ? 2000 : 10000)) return fail('未收到可验证的立体声数据，已停止共享。');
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
        backend({ launch, input, ready:() => { verified = true; }, fail, excluded, temporary, signal });
    } catch { fail('无法启动隔离采集，请检查本机音频服务。'); }
    return stop;
}
module.exports = { capability, capture, windows };
