const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { developmentBuild, verifyAssets } = require('../scripts/development-build.cjs');

const build = {
    GITHUB_ACTIONS:'true', GITHUB_SHA:'ab12345'+'6'.repeat(33), GITHUB_REF_NAME:'dev',
    PLUS_BUILD_TIME:'2026-12-30T12:34:56.789Z', RUNNER_OS:'Linux'
};

test('development artifacts are platform-specific and independent of the release version',()=>{
    for (const [os,name,ext] of [['Linux','linux','AppImage'],['Windows','windows','exe']]) {
        const {artifact,filename,metadata} = developmentBuild({...build,RUNNER_OS:os});
        assert.equal(artifact,'EverMeet-DEV-ab12345-'+name+'-x64');
        assert.equal(filename,artifact+'.'+ext);
        assert.deepEqual(metadata,{
            plusBuild:'ci',plusCommit:build.GITHUB_SHA,plusBranch:'dev',plusBuildTime:build.PLUS_BUILD_TIME
        });
    }
});

test('nested SDK and artwork must be present and byte-identical in the ASAR',async t=>{
    const asar = require('@electron/asar');
    const out = path.join(__dirname,'../out');
    fs.mkdirSync(out,{recursive:true});
    const dir = fs.mkdtempSync(path.join(out,'verify-asar-'));
    const root = path.join(dir,'source');
    const home = path.join(root,'app/ui-dist/home.js');
    fs.mkdirSync(path.dirname(home),{recursive:true});
    const ui=['home.js','meeting.js','viewer.js','common.css'].map(file=>path.join(path.dirname(home),file));
    for (const file of ui) fs.writeFileSync(file,'built');
    const sdk = path.join(root,'app/sdk/vendor/dist/umd/lib-jitsi-meet.min.js');
    const art = path.join(root,'app/assets/jitsi/welcome-background.png');
    for (const file of [sdk,art]) fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(sdk,'sdk');
    const missing = path.join(dir,'missing.asar');
    const complete = path.join(dir,'complete.asar');
    t.after(()=>{
        asar.uncache(missing);
        asar.uncache(complete);
        fs.rmSync(dir,{recursive:true,force:true});
    });
    await asar.createPackageFromFiles(root,missing,[...ui,sdk]);
    fs.writeFileSync(art,Buffer.from([0,255,1]));
    await asar.createPackageFromFiles(root,complete,[...ui,sdk,art]);
    verifyAssets(complete,root);
    assert.throws(()=>verifyAssets(missing,root),/welcome-background.*not found/);
    fs.writeFileSync(sdk,'bad');
    assert.throws(()=>verifyAssets(complete,root),/Asset mismatch: .*lib-jitsi-meet/);
});

test('the new product keeps the original Windows install key and ships license notices',()=>{
    const config = require('js-yaml').load(fs.readFileSync(path.join(__dirname,'../electron-builder.yml'),'utf8'));
    const pkg = require('../package.json');
    assert.equal(config.appId,'org.jitsiplus.desktop');
    assert.equal(config.nsis.perMachine,false);
    assert.equal(config.productName,'EverMeet');
    assert.equal(pkg.productName,config.productName);
    assert.equal(pkg.license,'Apache-2.0');
    const files = config.extraResources.map(r=>r.to);
    for (const file of ['LICENSE','NOTICE','THIRD_PARTY_NOTICES.txt','jitsi-meet/LICENSE.txt',
        'jitsi-meet/NOTICE.txt','lib-jitsi-meet/LICENSE','lib-jitsi-meet/lib-jitsi-meet.min.js.LICENSE.txt',
        'xmldom/LICENSE','frontend/NOTICES.txt']) assert.ok(files.includes('licenses/'+file),file);
});

test('branch stays opaque and malformed build inputs fail closed',()=>{
    const branch = 'test/$('+'value)';
    const result = developmentBuild({...build,GITHUB_REF_NAME:branch});
    assert.equal(result.metadata.plusBranch,branch);
    assert.equal(result.filename,developmentBuild(build).filename);
    for (const invalid of [
        { GITHUB_ACTIONS:'false' }, { GITHUB_SHA:'ab12345' }, { GITHUB_SHA:'x'.repeat(40) },
        { GITHUB_REF_NAME:'dev\nOTHER=value' }, { GITHUB_REF_NAME:'' },
        { PLUS_BUILD_TIME:'yesterday' }, { RUNNER_OS:'macOS' }
    ]) assert.throws(()=>developmentBuild({...build,...invalid}));
});

test('desktop workflow keeps read-only main push and manual dispatch, and checks before upload',()=>{
    const {load,JSON_SCHEMA} = require('js-yaml');
    const workflow = load(fs.readFileSync(path.join(__dirname,'../.github/workflows/preview.yml'),'utf8'),
        { schema:JSON_SCHEMA });
    assert.equal(workflow.name,'Development Build');
    assert.deepEqual(Object.keys(workflow.on).sort(),['push','workflow_dispatch']);
    assert.deepEqual(workflow.on.push.branches,['main']);
    assert.deepEqual(workflow.permissions,{contents:'read'});
    const {steps} = workflow.jobs.package;
    const prepare = steps.findIndex(s=>s.id === 'development');
    const verify = steps.findIndex(s=>s.run === 'node scripts/development-build.cjs verify');
    const upload = steps.findIndex(s=>s.uses?.startsWith('actions/upload-artifact@'));
    assert.ok(prepare >= 0 && prepare < verify && verify < upload);
    assert.equal(steps[upload].with.name,'${{ steps.development.outputs.artifact }}');
    assert.ok(steps[upload].with.path.includes('dist/${{ env.PLUS_PACKAGE }}'));
    assert.equal(steps[upload].with['if-no-files-found'],'error');
    const builds = steps.filter(step=>step.run?.includes('electron-builder'));
    assert.equal(builds.length,2);
    for (const step of builds) {
        assert.match(step.run,/--publish never/);
        assert.match(step.run,/--config.artifactName=/);
    }
    for (const step of steps) assert.doesNotMatch(step.run || '',/\$\{\{/);
});
