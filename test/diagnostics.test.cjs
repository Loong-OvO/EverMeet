const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { create, limit, trusted } = require('../app/diagnostics/store.cjs');

function setup(t) {
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'plus-diag-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const open = (version='1.0.0-preview.2',build) => create(dir,version,'linux',build);
    open.file = path.join(dir,'diagnostics.json');
    return open;
}

test('channel defaults follow build metadata, explicit choices survive restart',t=>{
    const open = setup(t);
    assert.equal(open('1.0.0','ci').action('view').enabled,true);
    const preview = open();
    assert.equal(preview.action('view').rows[0].code,'LINUX');
    const stable = open('1.0.0');
    assert.deepEqual(stable.action('view').rows,[]);
    stable.record('xmpp','DENIED');
    assert.equal(stable.action('export').report,undefined);
    assert.equal(stable.action('enable').enabled,true);
    assert.equal(open('1.0.1').action('view').enabled,true);
    const off = open().action('disable');
    assert.equal(off.enabled,false);
    assert.deepEqual(off.rows,[]);
    assert.equal(open('2.0.0-preview.1').action('view').enabled,false);
    assert.equal(open('2.0.0').action('view').enabled,false);
});

test('no reflection or implicit conversion, including on reload and export',t=>{
    const open = setup(t);
    const log = open();
    const sample = 'SYNTHETIC_PRIVATE';
    const attack = new Proxy({}, {get(){throw Error(sample);}});
    for (const input of [sample,'<script>', 'Cookie: '+sample, 'eyJ.fake.fake',attack,Symbol(),null,[],Error(sample)]) {
        log.record(input,'DENIED');
        log.record('xmpp',input);
    }
    log.record('xmpp','DENIED',attack);
    const state = open().action('export');
    assert.equal(state.rows.at(-2).code,'DENIED');
    assert.equal(state.rows.at(-3).code,'UNKNOWN');
    assert.doesNotMatch(state.report,/SYNTHETIC|script|Cookie|eyJ/);
    assert.equal(state.rows.length,21);
    assert.doesNotMatch(fs.readFileSync(open.file,'utf8'),/SYNTHETIC|script|Cookie|eyJ/);
    assert.equal(state.rows[0].version,'1.0.0-preview.2');
    assert.ok(state.report.includes('DENIED'));
    assert.equal(log.action(attack),null);
});

test('bounded history, disable blocks access and recording, clear also works while off',t=>{
    const open = setup(t);
    const log = open();
    for (let i=0;i<limit+10;i++) log.record('media','MIC_ON');
    assert.equal(log.action('view').rows.length,limit);
    assert.ok(log.action('view').rows.every(row=>row.code==='MIC_ON'));
    log.action('disable');
    log.record('callback','INVALID');
    assert.deepEqual(log.action('export').rows,[]);
    assert.equal(log.action('enable').rows.length,limit);
    assert.equal(log.action('view').rows.at(-2).code,'MIC_ON');
    log.action('disable');
    log.action('clear');
    assert.equal(open().action('enable').rows.length,1);
    assert.equal(log.action('clear').rows.length,0);
});

test('only the actual home main frame may invoke diagnostics',()=>{
    const mainFrame = {url:'file:///index.html'};
    const sender = {mainFrame};
    const panel = {webContents:sender,isDestroyed:()=>false};
    const allowed = (wc,frame)=>trusted(panel,{sender:wc,senderFrame:frame},mainFrame.url);
    assert.ok(allowed(sender,mainFrame));
    assert.ok(!allowed({},mainFrame));
    assert.ok(!allowed(sender,{...mainFrame}));
    assert.ok(!trusted(panel,{sender,senderFrame:mainFrame},'file:///other.html'));
    assert.ok(!allowed(sender,null));
});

test('untrusted history is reconstructed, malformed and oversized files fail closed',t=>{
    const open = setup(t);
    const extra = 'SYNTHETIC_PRIVATE';
    const events = [
        [1,'start','WIN',extra,extra], [2,'xmpp','AUTH',extra],
        [3,'__proto__','OK'], [4,'sdk','constructor'], [extra,'media','OK'],
        [5,extra,'OK'], [6,'connect',extra], [7,['login'],'OK'], [8,'room',['OK']]
    ];
    fs.writeFileSync(open.file,JSON.stringify({events, preference:'auto',extra}));
    const state = open().action('export');
    assert.equal(state.rows.length,3);
    assert.doesNotMatch(state.report,/SYNTHETIC/);
    assert.doesNotMatch(fs.readFileSync(open.file,'utf8'),/SYNTHETIC/);
    for (const bad of ['{',' '.repeat(65537)]) {
        fs.writeFileSync(open.file,bad);
        const log = open();
        assert.deepEqual(log.action('export'),{enabled:false,fault:true,rows:[]});
        assert.equal(log.action('clear').fault,false);
        assert.equal(open().action('view').enabled,false);
    }
});

test('storage errors never propagate to meeting code or disclose paths',t=>{
    const open = setup(t);
    const log = open();
    fs.unlinkSync(open.file);
    fs.mkdirSync(open.file);
    log.record('xmpp','AUTH');
    assert.equal(log.action('view').fault,true);
    assert.deepEqual(log.action('disable'),{enabled:false,fault:true,rows:[]});
    assert.ok(fs.statSync(open.file).isDirectory());
});

test('all SDK failures and lifecycle stages round-trip through disk and export',t=>{
    const {errors,lifecycle} = require('../app/sdk/status.cjs');
    const open = setup(t);
    const log = open();
    for (const key of Object.keys(errors)) log.record('room',key);
    const stages = ['config','login','callback','sdk','connect','xmpp','room','join','wait','joined'];
    const status = lifecycle(({stage,code})=>log.record(stage,code));
    for (const stage of stages) status.step(stage,()=>assert.fail());
    status.end('LOST');
    const rows = open().action('export').report.trim().split('\n').slice(1).map(line=>JSON.parse(line));
    assert.ok(rows.every(r=>r.code !== 'UNKNOWN'));
    assert.ok(Object.keys(errors).every(code=>rows.some(r=>r.code===code)));
    assert.deepEqual(rows.slice(-4,-1).map(r=>r.code),['OK','LOST','END']);
});

test('only an Actions build marks the packaged configuration as CI',t=>{
    const hook = require('../scripts/build-channel.cjs');
    const old = process.env.GITHUB_ACTIONS;
    t.after(()=>{ if (old === undefined) delete process.env.GITHUB_ACTIONS; else process.env.GITHUB_ACTIONS = old; });
    const config = {extraMetadata:{existing:true}};
    delete process.env.GITHUB_ACTIONS;
    hook({packager:{config}});
    assert.deepEqual(config.extraMetadata,{existing:true});
    process.env.GITHUB_ACTIONS = 'true';
    hook({packager:{config}});
    assert.deepEqual(config.extraMetadata,{existing:true,plusBuild:'ci'});
});

test('only canonical build metadata, component ids, session numbers and safe frames reach each sink',t=>{
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'plus-privacy-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const lines = [];
    const meta={plusBuild:'ci',plusBranch:'dev',plusCommit:'a'.repeat(40),plusBuildTime:'2026-08-01T00:00:00Z'};
    const log=create(dir,'1.2.0','linux','ci',meta,row=>lines.push(row));
    assert.equal(log.label,'DEV-aaaaaaa');
    const bad = 'SYNTHETIC_PRIVATE';
    log.record('closed','END','sdk',12,'host','EXPIRED','call:256');
    log.record('renderer','JS_ERROR',bad,bad,bad,bad,bad);
    for (let i=0;i<200;i++) log.record('console','PAGE_WARN','console',12,'visitor');
    const result=log.action('export');
    assert.ok(result.rows.length<30);
    const end = result.rows.find(row=>row.code==='END');
    assert.equal(end.endReason,'EXPIRED');
    assert.equal(end.stack,'call:256');
    assert.equal(end.session,12);
    assert.equal(JSON.parse(result.report.split('\n')[0]).build.sha,meta.plusCommit);
    assert.ok(!JSON.stringify(lines).includes(bad) && !result.report.includes(bad));
    const count=lines.length;
    log.action('disable');
    log.record('console','PAGE_ERROR');
    assert.equal(lines.length,count);
    assert.ok(!log.action('export').report);
    log.action('clear');
    assert.equal(log.action('enable').rows.length,1);
    const corrupt=create(dir,'1.2.0','linux','ci',{plusBuild:'ci',plusBranch:bad,plusCommit:bad,plusBuildTime:bad});
    assert.ok(!corrupt.action('export').report.includes(bad));
});

test('chronological JSONL, live events and terminal agree including native failures across restart',t=>{
    const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'evermeet-stream-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const lines=[];
    const log=create(dir,'1.0.0','linux','ci',{},row=>lines.push(row));
    const native='WASAPI INITIALIZE_48000_S16_STEREO HRESULT=0x88890008';
    const inbound='JVB verify audio=128 video=0 baseline=0 repair=0';
    log.record('helper','NATIVE_ERROR','helper',3,'host',null,null,native,2);
    log.record('bridge','INBOUND','guest',3,'share',null,null,inbound,2);
    log.record('engine','LOG','sdk',3,'host',null,'vendor:1:123','Conference left',0,'debug');
    const hostile=new Proxy({},{get(){throw Error('SYNTHETIC');}});
    for(const value of [hostile,'SYNTHETIC','WASAPI CLIENT https://example.invalid','SYNTHETIC\nWASAPI START',
        '192.0.2.1','eyJ.fake.fake','cookie=private','v=0','会议成员小满','C:\\Users\\private','WASAPI WAIT\r']){
        log.record('console','LOG','panel',3,'host',null,'main:123\n',value,2,'info');
        log.record('helper','NATIVE','helper',3,'share',null,null,value,2);
    }
    const {report,rows}=log.action('export');
    const [header,...events]=report.trim().split('\n').map(line=>JSON.parse(line));
    assert.equal(header.version,'1.0.0');
    assert.deepEqual(events,JSON.parse(JSON.stringify(lines)));
    assert.deepEqual(rows,lines);
    assert.ok(events.every((r,i)=>!r.build&&(!i||r.time>=events[i-1].time)));
    assert.equal(events[1].message,native);
    assert.equal(events[2].message,inbound);
    assert.equal(events[2].attempt,2);
    assert.equal(events[3].stack,'vendor:1:123');
    assert.doesNotMatch(report,/SYNTHETIC|https:|192\.0|eyJ|cookie|小满|private|WASAPI WAIT/);
    const again=create(dir,'1.0.0','linux','ci');
    assert.deepEqual(again.action('view').rows.slice(0,-1),rows);
});

test('only local stack locations and known exception classes survive, per component',t=>{
    const {exception,detail}=require('../app/diagnostics/messages.cjs');
    const error=new TypeError('synthetic private');
    error.stack='TypeError: synthetic private\n    at f (file:///tmp/private/host.cjs:21:33)\n    at unsafe:12\n    at /private/main.cjs:12:4';
    const [message,frame]=exception(error);
    assert.equal(message,'TypeError');
    assert.equal(frame,'host:21:33 > main:12:4');
    assert.equal(detail('bridge','JVB lastN=0 maxHeight=0 audioXall=false'),null);
    assert.deepEqual(exception(new Proxy(error,{get(){throw Error();}})),['[redacted]',null]);
    const log=setup(t)();
    for (const owner of ['viewer','panel','viewer']) {
        log.record('console','LOG',owner,0,'app',null,frame,message,0,'error');
    }
    const filtered=log.action('export');
    assert.equal(filtered.rows.length,3);
    assert.equal(filtered.rows.at(-1).stack,frame);
    assert.doesNotMatch(filtered.report,/private|unsafe|tmp/);
});

test('preview displays the package version, preserves provenance and honors opt-out',t=>{
    const dir=path.dirname(setup(t).file);
    const version='1.0.0-preview.1';
    const meta={plusBuild:'ci',plusChannel:'preview',plusCommit:'a'.repeat(40),plusBranch:'main'};
    const open=()=>create(dir,version,'linux','ci',meta);
    const log=open();
    assert.equal(log.label,version);
    assert.equal(log.enabled,true);
    const header=JSON.parse(log.action('export').report.split('\n')[0]);
    assert.equal(header.version,version);
    assert.equal(header.build.build,'preview');
    assert.equal(header.build.sha,meta.plusCommit);
    assert.equal(header.build.channel,'main');
    log.action('disable');
    assert.equal(open().enabled,false);
    assert.equal(create(dir,version,'linux','ci',{...meta,plusChannel:'dev'}).label,'DEV-aaaaaaa');
});
