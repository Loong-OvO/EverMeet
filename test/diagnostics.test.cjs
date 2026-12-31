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
    assert.equal(state.rows.at(1).code,'DENIED');
    assert.equal(state.rows.at(2).code,'UNKNOWN');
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
    const rows = JSON.parse(open().action('export').report);
    assert.ok(rows.every(r=>r.code !== 'UNKNOWN'));
    assert.ok(Object.keys(errors).every(code=>rows.some(r=>r.code===code)));
    assert.deepEqual(rows.slice(1,4).map(r=>r.code),['END','LOST','OK']);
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
    assert.equal(JSON.parse(result.report)[0].build.sha,meta.plusCommit);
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
