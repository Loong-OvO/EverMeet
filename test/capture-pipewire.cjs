// Explicit opt-in integration test. Run with node, never against the desktop server.
// No hardware monitors, session bus, physical sinks or microphone in this graph.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const inspect = require('../app/isolation.js');

async function test() {
    const parent = path.resolve(__dirname,'../out');
    fs.mkdirSync(parent,{recursive:true});
    const dir = fs.mkdtempSync(path.join(parent,'pw-'));
    Object.assign(process.env, {
        HOME:dir, XDG_RUNTIME_DIR:dir, XDG_CONFIG_HOME:dir, XDG_STATE_HOME:dir,
        PIPEWIRE_RUNTIME_DIR:dir, PIPEWIRE_REMOTE:'pipewire-0', PULSE_SERVER:'unix:' + dir + '/pulse/native',
        DBUS_SESSION_BUS_ADDRESS:'unix:path=' + dir + '/bus', DBUS_SYSTEM_BUS_ADDRESS:'unix:path=' + dir + '/system'
    });
    for (const key of ['WAYLAND_DISPLAY','DISPLAY','PIPEWIRE_CONFIG_DIR','PIPEWIRE_CONFIG_NAME']) delete process.env[key];
    const children = [];
    function run(command,args=[]) {
        const child = command === 'node'
            ? spawn(process.execPath,args,{ stdio:['pipe','ignore','inherit','ipc'], cwd:path.resolve(__dirname,'..') })
            : spawn('/usr/bin/' + command,args,{ stdio:['pipe','ignore','ignore'] });
        children.push(child);
        child.stdin.on('error', () => {});
        return child;
    }
    function player(left,right) {
        const child = run('pw-cat',['-p','--raw','--channels=2','--rate=48000','--format=s16',
            '--channel-map=FL,FR','-']);
        const block = Buffer.alloc(4800*4);
        for (let i=0;i<4800;i++) {
            block.writeInt16LE(Math.round(4000*Math.sin(i*2*Math.PI*left/48000)),i*4);
            block.writeInt16LE(Math.round(4000*Math.sin(i*2*Math.PI*right/48000)),i*4+2);
        }
        function write() {
            while (!child.stdin.destroyed && child.stdin.write(block)) { /* fill pipe */ }
            if (!child.stdin.destroyed) child.stdin.once('drain',write);
        }
        write();
        return child;
    }
    let stop;
    try {
        run('pipewire');
        await delay(300);
        assert.ok(fs.statSync(path.join(dir,'pipewire-0')).isSocket());
        run('wireplumber',['-p','policy']);
        run('pipewire-pulse'); // creates the private auto_null sink
        await delay(550);
        const source = player(440,880);
        if (process.argv.includes('--client')) {
            const child = spawn(require('electron'), [
                '--headless','--ozone-platform=headless','--ozone-override-screen-size=1440,1000','--disable-gpu','--alsa-output-device=null',
                '--disable-background-networking','--use-fake-device-for-media-stream','--user-data-dir=' + dir,
                path.resolve(__dirname,'capture-flow.cjs')
            ],{ stdio:['ignore','inherit','inherit'], timeout:50000 });
            children.push(child);
            const [code] = await once(child,'exit');
            assert.equal(code,0);
            return;
        }
        const primary = player(1370,1370);
        const popup = player(1370,1370);
        await delay(550);
        const worker = run('node',['-e',`
            const { capture } = require('./app/capture/audio.cjs');
            const excluded = process.argv.slice(1).map(Number);
            capture({ excluded:() => excluded,
                send:frame => process.send({ samples:Buffer.from(frame.buffer).toString('base64') }),
                error:reason => { process.send({ reason }); process.disconnect(); }
            });
        `,String(primary.pid),String(popup.pid)]);
        stop = () => worker.kill();
        const left = [], right = [];
        let reason;
        worker.on('message', data => {
            if (data.reason) { reason = data.reason; return; }
            const frame = Buffer.from(data.samples,'base64');
            for (let i=0; i<frame.length; i+=4) {
                left.push(frame.readInt16LE(i)/32768);
                right.push(frame.readInt16LE(i+2)/32768);
            }
        });
        for (let i=0;i<80 && left.length<72000 && !reason;i++) await delay(100);
        assert.ok(!reason,reason);
        assert.ok(left.length >= 72000,'no verified audio');
        const report = inspect(left,right,48000);
        assert.equal(report.result,'clear');
        const exit = once(worker,'exit');
        source.kill();
        await Promise.race([exit, delay(3000, null, {ref:false})]);
        assert.match(reason,/停止|改变|断开|中断/);
        assert.equal(worker.exitCode,0);
        assert.equal(primary.exitCode,null);
        assert.equal(popup.exitCode,null);
        console.log('PIPEWIRE_OK',report,reason);
    } finally {
        stop?.();
        await Promise.all(children.reverse().map(async child => {
            if (child.exitCode !== null || child.signalCode) return;
            const closed = once(child,'close');
            child.kill();
            await closed;
        }));
        fs.rmSync(dir,{recursive:true,force:true});
    }
}
test().catch(error => { console.error(error); process.exitCode = 1; });
