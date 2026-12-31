const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { spawnSync } = require('node:child_process');
const { windows } = require('../app/capture/audio.cjs');

function isolated(t) {
    const parent = path.resolve(__dirname,'../out');
    fs.mkdirSync(parent,{recursive:true});
    const temporary = fs.mkdtempSync(path.join(parent,'wasapi-'));
    t.after(() => fs.rmSync(temporary,{force:true,recursive:true}));
    return temporary;
}

test('Windows helper always targets the application root, rejects missing or invalid format handshake', t => {
    for (const ok of [true,false]) {
        const child = Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough()});
        const frames = [];
        let verified = false, failed = false;
        windows({
            temporary:isolated(t),fail:()=>{failed = true;},ready:()=>{ verified = true; },
            launch(command,args,options) {
                assert.match(command,/powershell\.exe$/i);
                assert.ok(args.includes('-NoProfile'));
                assert.ok(args.at(-1).endsWith('[PlusLoopback]::Capture(' + process.pid + ')'));
                assert.equal(options.env.TMP,options.cwd);
                return child;
            },
            input:()=>chunk=>{ assert.ok(verified); frames.push(chunk); }
        });
        assert.match(child.stdin.read().toString(),/ProcessLoopback, pid, ExcludeTargetProcessTree/);
        child.stdout.write('PLUS-S16');
        assert.equal(verified,false);
        child.stdout.write(ok ? 'LE-48000-2\n1234' : 'LE-44100-1\n1234');
        assert.equal(verified,ok);
        assert.equal(failed,!ok);
        assert.equal(Buffer.concat(frames).toString(),ok ? '1234' : '');
        child.emit('close');
    }
});

test('Windows PowerShell compiles the WASAPI helper without opening a device',
    {skip:process.platform !== 'win32'}, t => {
        const dir = isolated(t);
        const result = spawnSync(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
            ['-NoProfile','-NonInteractive','-Mta','-Command',
                "$ErrorActionPreference='Stop'; Add-Type -TypeDefinition ([Console]::In.ReadToEnd()); [PlusLoopback].Name"],
            { cwd:dir, env:{...process.env,TEMP:dir,TMP:dir}, timeout:20000, windowsHide:true,
                input:fs.readFileSync(path.resolve(__dirname,'../app/capture/windows.cs')),encoding:'utf8' });
        assert.equal(result.status,0,result.stderr);
        assert.match(result.stdout,/PlusLoopback/);
    });
