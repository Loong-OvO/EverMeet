// Trusted workflow code only. No package install or artifact imports.
const assert=require('node:assert/strict');
const env=process.env;
const repo=env.GITHUB_REPOSITORY;
const root=env.GITHUB_API_URL+'/repos/'+repo;
async function api(path,method='GET',data,expected=200) {
    const response=await fetch(root+path,{
        method,redirect:'error',signal:AbortSignal.timeout(30000),
        headers:{Authorization:'Bearer '+env.GH_TOKEN,Accept:'application/vnd.github+json',
            'Content-Type':'application/json','X-GitHub-Api-Version':'2026-03-10'},
        body:data && JSON.stringify(data)
    });
    if (response.status!==expected) throw Error('GitHub '+method+' returned '+response.status);
    return expected===204?null:response.json();
}
function checkRun(run,id,file,title) {
    assert.ok(Number.isSafeInteger(id) && id>0);
    assert.equal(run.id,id);
    assert.equal(run.run_attempt,1);
    assert.equal(run.repository.full_name,repo);
    assert.equal(run.head_repository.full_name,repo);
    assert.equal(run.head_sha,env.GITHUB_SHA);
    assert.equal(run.head_branch,'main');
    assert.equal(run.event,'workflow_dispatch');
    assert.equal(run.path,'.github/workflows/'+file);
    if (title) assert.equal(run.display_title,title);
}
async function mainHead(){
    assert.equal(env.GITHUB_REF,'refs/heads/main');
    assert.equal(require('node:child_process').execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),env.GITHUB_SHA);
    assert.equal(env.GITHUB_RUN_ATTEMPT,'1');
    assert.equal((await api('/git/ref/heads/main')).object.sha,env.GITHUB_SHA);
}
module.exports={api,checkRun,mainHead};
