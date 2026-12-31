const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { spawnSync } = require('node:child_process');
const { windows, helper } = require('../app/capture/audio.cjs');

test('Windows helper always targets the application root, rejects missing or invalid format handshake', () => {
    for (const ok of [true,false]) {
        const child = Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough()});
        const frames = [];
        let verified = false, failed = false;
        windows({
            fail:()=>{failed = true;},ready:()=>{ verified = true; },
            launch(command,args,options) {
                assert.equal(command, helper);
                assert.deepEqual(args, [String(process.pid)]);
                assert.equal(options.cwd,path.dirname(helper));
                return child;
            },
            input:()=>chunk=>{ assert.ok(verified); frames.push(chunk); }
        });
        assert.match(fs.readFileSync(path.resolve(__dirname,'../app/capture/windows.cs'),'utf8'),
            /ProcessLoopback, pid, ExcludeTargetProcessTree/);
        child.stdout.write('PLUS-S16');
        assert.equal(verified,false);
        child.stdout.write(ok ? 'LE-48000-2\n1234' : 'LE-44100-1\n1234');
        assert.equal(verified,ok);
        assert.equal(failed,!ok);
        assert.equal(Buffer.concat(frames).toString(),ok ? '1234' : '');
        child.emit('close');
    }
});

test('Windows builds an x64 helper and checks the capture ABI without opening a device',
    {skip:process.platform !== 'win32'}, () => {
        if (!fs.existsSync(helper)) require('../scripts/build-wasapi.cjs');
        const result = spawnSync(helper, ['--check'], { timeout:10000, windowsHide:true, encoding:'utf8' });
        assert.equal(result.status,0,result.stderr);
        assert.equal(result.stdout.trim(),'PLUS_WASAPI_X64_OK');
        assert.equal(spawnSync(helper, ['0']).status,2);
        const failure=spawnSync(helper,['--check-failure'],{encoding:'utf8',timeout:10000,windowsHide:true});
        assert.equal(failure.status,1);
        assert.equal(failure.stdout,'');
        assert.equal(failure.stderr.trim(),'WASAPI CHECK HRESULT=0x88890008');
    });

test('split helper errors retain only stage + HRESULT, never stderr or pre-handshake bytes',()=>{
    {
        const child={stdout:new PassThrough(),stderr:new PassThrough()};
        const events=[];
        let ready=false,pcm=false;
        windows({launch:()=>child,ready:()=>{ready=true;},fail:()=>assert.fail(),
            input:()=>()=>{pcm=true;},trace:(code,message)=>events.push({code,message})});
        child.stderr.write('WASAPI EXCLUDE_TREE\r\nWASAPI ACTIV');
        child.stderr.write('ATION HRESULT=0x88890008\r\nWASAPI CLIENT https://private.invalid\n');
        child.stderr.write('WASAPI '+'X'.repeat(500)+'WASAPI START\n');
        child.stdout.write('PLUS-S16');
        assert.ok(!ready&&!pcm);
        assert.deepEqual(events.slice(-2),[
            {code:'NATIVE',message:'WASAPI EXCLUDE_TREE'},
            {code:'NATIVE_ERROR',message:'WASAPI ACTIVATION HRESULT=0x88890008'}
        ]);
    }
});
