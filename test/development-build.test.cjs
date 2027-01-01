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
            plusBuild:'ci',plusChannel:'dev',plusCommit:build.GITHUB_SHA,plusBranch:'dev',plusBuildTime:build.PLUS_BUILD_TIME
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
    const ui=['home.js','meeting.js','viewer.js','floating.js','common.css'].map(file=>path.join(path.dirname(home),file));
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
    const floating = path.join(path.dirname(home),'floating.js');
    fs.writeFileSync(floating,'changed');
    assert.throws(()=>verifyAssets(complete,root),/Asset mismatch: .*floating/);
    fs.writeFileSync(floating,'built');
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

const { verifyMetadata, checksum } = require('../scripts/development-build.cjs');
const manual = {...build, GITHUB_EVENT_NAME:'workflow_dispatch', GITHUB_REF_TYPE:'branch'};

test('only explicit manual previews from dev and main select the fixed version',()=>{
    const dev = developmentBuild(build);
    assert.equal(developmentBuild({...manual,PLUS_CHANNEL:'preview',RUNNER_OS:'Windows'}).filename,
        'EverMeet-1.0.0-preview.1-windows-x64.exe');
    for (const env of [manual,{...manual,PLUS_CHANNEL:'dev'},{...build,GITHUB_EVENT_NAME:'push',GITHUB_REF_NAME:'main'}]){
        assert.equal(developmentBuild(env).filename,dev.filename);
        assert.equal(developmentBuild(env).version,require('../package.json').version);
    }
    for (const branch of ['dev','main']) {
        const preview = developmentBuild({...manual,GITHUB_REF_NAME:branch,PLUS_CHANNEL:'preview'});
        assert.equal(preview.filename,'EverMeet-1.0.0-preview.1-linux-x64.AppImage');
        const pkg = {...require('../package.json'),...preview.metadata,version:preview.version};
        verifyMetadata(pkg,preview);
        for (const key of ['plusBranch','plusCommit','plusBuildTime','plusBuild','plusChannel','version']) {
            assert.throws(()=>verifyMetadata({...pkg,[key]:undefined},preview));
            assert.throws(()=>verifyMetadata({...pkg,[key]:key==='version'?dev.version:'dev-invalid'},preview));
        }
        assert.throws(()=>verifyMetadata(pkg,dev));
    }
    for (const invalid of [{PLUS_CHANNEL:'DEV'}, {PLUS_CHANNEL:''}, {PLUS_CHANNEL:'preview\nPATH=other'},
        {PLUS_CHANNEL:'../preview'}, {PLUS_CHANNEL:'1.0.0-preview.1'}, {GITHUB_EVENT_NAME:'push'},
        {GITHUB_REF_TYPE:'tag'}, {GITHUB_REF_NAME:'feature'}, {RUNNER_ARCH:'ARM64'}]){
        assert.throws(()=>developmentBuild({...manual,PLUS_CHANNEL:'preview',...invalid}));
    }
});

test('installer manifests use portable LF, exact filenames and verified bytes on each OS',t=>{
    const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'artifact with spaces-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    for(const os of ['Windows','Linux']){
        const env={...manual,RUNNER_OS:os,PLUS_CHANNEL:'preview'};
        const filename='EverMeet-1.0.0-preview.1-'+(os==='Windows'?'windows-x64.exe':'linux-x64.AppImage');
        env.PLUS_PACKAGE=filename;
        const file=path.join(dir,filename);
        const list=path.join(dir,'SHA256-'+os.toLowerCase()+'.txt');
        assert.throws(()=>checksum(env,true,dir));
        fs.writeFileSync(file,'abc');
        assert.throws(()=>checksum({...env,PLUS_PACKAGE:'../wrong'},true,dir));
        checksum(env,true,dir);
        const line='ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  '+filename+'\n';
        assert.equal(fs.readFileSync(list,'utf8'),line);
        fs.writeFileSync(file,'changed');
        assert.throws(()=>checksum(env,false,dir));
        fs.writeFileSync(file,'abc');
        fs.writeFileSync(list,line+line);
        assert.throws(()=>checksum(env,false,dir));
    }
});

test('workflow dispatch defaults to dev and checks both installers before upload',()=>{
    const workflow=require('js-yaml').load(fs.readFileSync(path.join(__dirname,'../.github/workflows/preview.yml'),'utf8'));
    const {channel}=workflow.on.workflow_dispatch.inputs;
    assert.equal(channel.default,'dev');
    assert.deepEqual(channel.options,['dev','preview','stable']);
    const {steps}=workflow.jobs.package;
    const {env}=steps.find(s=>s.id==='development');
    assert.equal(env.PLUS_CHANNEL,"${{ inputs.channel || 'dev' }}");
    const checks=steps.findIndex(s=>s.run==='node scripts/development-build.cjs checksum');
    for (const term of ['npm test','build:wasapi','--appimage-extract','NSIS installation failed','WASAPI check failed']) {
        const i=steps.findIndex(s=>s.run?.includes(term));
        assert.ok(i>=0&&i<checks);
    }
    assert.equal(steps[checks+1].with.path.trim().split('\n').length,2);
});
