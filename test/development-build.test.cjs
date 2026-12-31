const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { developmentBuild } = require('../scripts/development-build.cjs');

const build = {
    GITHUB_ACTIONS:'true', GITHUB_SHA:'ab12345'+'6'.repeat(33), GITHUB_REF_NAME:'dev',
    PLUS_BUILD_TIME:'2026-12-30T12:34:56.789Z', RUNNER_OS:'Linux'
};

test('development artifacts are platform-specific and independent of the release version',()=>{
    for (const [os,name,ext] of [['Linux','linux','AppImage'],['Windows','windows','exe']]) {
        const {artifact,filename,metadata} = developmentBuild({...build,RUNNER_OS:os});
        assert.equal(artifact,'Jitsi-Plus-DEV-ab12345-'+name+'-x64');
        assert.equal(filename,artifact+'.'+ext);
        assert.deepEqual(metadata,{
            plusBuild:'ci',plusCommit:build.GITHUB_SHA,plusBranch:'dev',plusBuildTime:build.PLUS_BUILD_TIME
        });
    }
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
