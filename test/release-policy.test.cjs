const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const yaml=require('js-yaml');
const {plan}=require('../scripts/release-plan.cjs');
const {packages,notes}=require('../scripts/release.cjs');
const {jobName,unassigned,skipped}=require('../scripts/mac-queue.cjs');
const {developmentBuild}=require('../scripts/development-build.cjs');
const {create}=require('../app/diagnostics/store.cjs');
const manual={GITHUB_REF:'refs/heads/main',GITHUB_REF_TYPE:'branch',GITHUB_REF_NAME:'main',
    GITHUB_ACTIONS:'true',GITHUB_SHA:'8'.repeat(40),GITHUB_RUN_ATTEMPT:'1',
    GITHUB_EVENT_NAME:'workflow_dispatch',PLUS_BUILD_TIME:'2027-01-01T00:00:00.000Z',RUNNER_OS:'Linux'};

test('release requires explicit version, matching channel and manual main dispatch',()=>{
    for (const tag of ['','1.0.0','v01.0.0','v1.02.0','v1.0.1+meta','v1.0.0-preview.1',
        'v1.2.0-preview.0','v1.2.0-preview.01','v1.2.0-beta.1','v1.0.0\n','v1.0.0\nX=y','v65536.0.0']){
        for (const channel of ['preview','stable']) assert.throws(()=>plan(channel,tag,manual,true));
    }
    for (const bad of [{GITHUB_EVENT_NAME:'push'},{GITHUB_REF_TYPE:'tag'},{GITHUB_RUN_ATTEMPT:'2'},
        {GITHUB_REF:'refs/heads/dev',GITHUB_REF_NAME:'dev'},{GITHUB_SHA:'main'},{GITHUB_REF_NAME:'Main'}]){
        assert.throws(()=>plan('stable','v1.0.0',{...manual,...bad},true));
    }
    assert.throws(()=>plan('dev','',manual,true));
    assert.throws(()=>plan('preview','v1.0.0',manual));
    assert.throws(()=>plan('stable','v1.1.0-preview.1',manual));
    const first=plan('stable','v1.0.0',manual,true);
    assert.deepEqual(packages(first,'omitted').map(a=>a.filename),
        ['EverMeet-1.0.0-linux-x64.AppImage','EverMeet-1.0.0-windows-x64.exe']);
    assert.throws(()=>packages(first,'built'));
    for(const [channel,tag] of [['preview','v1.1.0-preview.1'],['stable','v2.0.0']]){
        const p=plan(channel,tag,manual,true);
        assert.equal(packages(p,'built').length,6);
        assert.equal(packages(p,'queue-timeout').length,4);
        assert.throws(()=>packages(p,'omitted'));
        assert.throws(()=>packages(p,'failure'));
        assert.match(notes(p,'queue-timeout'),/15 minutes/);
    }
});

test('stable package keeps exact about and export version, diagnostics off until enabled',t=>{
    const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'release-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const build=developmentBuild({...manual,RELEASE_TAG:'v1.0.0',PLUS_CHANNEL:'stable'});
    const open=()=>create(dir,build.version,'linux','ci',build.metadata);
    const log=open();
    assert.equal(log.label,'1.0.0');
    assert.equal(log.enabled,false);
    log.action('enable');
    const header=JSON.parse(open().action('export').report.split('\n')[0]);
    assert.equal(header.version,build.version);
    assert.equal(header.build.build,'stable');
    assert.equal(header.build.sha,manual.GITHUB_SHA);
    log.action('disable');
    assert.equal(open().enabled,false);
});

test('manual write authority and both queue outcomes stay separate from builds',()=>{
    const workflow=name=>yaml.load(fs.readFileSync('.github/workflows/'+name+'.yml','utf8'));
    const {jobs,on}=workflow('preview');
    assert.equal(on.workflow_dispatch.inputs.publish.default,false);
    assert.equal(jobs.publish.permissions.contents,'write');
    assert.equal(jobs.coordinate.permissions.actions,'write');
    assert.match(jobs.publish.if,/workflow_dispatch.*refs\/heads\/main/);
    assert.match(jobs.publish.if,/inputs.publish == true/);
    assert.deepEqual(jobs.publish.steps,jobs.verify.steps);
    assert.ok(!jobs.publish.steps.some(s=>/npm|download-artifact/.test(s.run||s.uses)));
    const child=workflow('mac-pack');
    assert.deepEqual(child.permissions,{contents:'read'});
    assert.equal(child.jobs.mac.name,jobName);
    assert.equal(child.jobs.mac['runs-on'],'macos-15');
    assert.equal(unassigned({status:'queued'}),true);
    for (const data of [{runner_id:1},{runner_name:'runner'},{status:'in_progress'},{conclusion:'failure'},
        {steps:[{started_at:'2027-01-01T00:10:01Z'}]}]) assert.equal(unassigned({status:'queued',...data}),false);
    const job={status:'completed',conclusion:'cancelled'};
    const run={...job,created_at:'2027-01-01T00:00:00Z',updated_at:'2027-01-01T00:15:01Z'};
    skipped({run,job});
    assert.throws(()=>skipped({run,job:{...job,runner_id:12}}));
    assert.throws(()=>skipped({run,job:{...job,conclusion:'failure'}}));
    assert.throws(()=>skipped({run:{...run,updated_at:run.created_at},job}));
});
