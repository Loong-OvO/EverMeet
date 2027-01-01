const assert=require('node:assert/strict');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {api,checkRun,mainHead}=require('./actions-api.cjs');
const {plan}=require('./release-plan.cjs');
const env=process.env;
const deadline=15*60*1000;
const jobName='Non-primary Mac Intel + ARM64 / 非主平台 仅轻测 可能有各种问题';
function unassigned(job) {
    return job.status==='queued' && !job.steps?.some(step=>step.started_at) && !job.conclusion && !job.runner_id && !job.runner_name && !job.completed_at;
}
async function inspect(id,title){
    const route='/actions/runs/'+id;
    const run=await api(route);
    checkRun(run,id,'mac-pack.yml',title);
    const {jobs,total_count}=await api(route+'/attempts/1/jobs');
    if (total_count===0 && run.status!=='completed') return {run};
    assert.equal(total_count,1);
    const [job]=jobs;
    assert.equal(job.run_id,id);
    assert.equal(job.run_attempt,1);
    assert.equal(job.head_sha,env.GITHUB_SHA);
    assert.equal(job.name,jobName);
    assert.deepEqual(job.labels,['macos-15']);
    assert.ok(Number.isSafeInteger(job.id) && job.id>0);
    return {run,job};
}
function skipped({run,job}){
    assert.equal(run.status,'completed');
    assert.equal(run.conclusion,'cancelled');
    assert.equal(job.status,'completed');
    assert.equal(job.conclusion,'cancelled');
    assert.ok(!job.runner_id && !job.runner_name && !job.steps?.some(s=>s.started_at));
    assert.ok(Date.parse(run.updated_at)-Date.parse(run.created_at)>=deadline);
}
async function dispatch(){
    await mainHead();
    const {channel,tag,extra}=plan(env.PLUS_CHANNEL,env.RELEASE_TAG,env);
    assert.ok(extra);
    const key=randomUUID();
    const {workflow_run_id:id}=await api('/actions/workflows/mac-pack.yml/dispatches','POST',{
        ref:'main',return_run_details:true,inputs:{version:tag,channel,key,commit:env.GITHUB_SHA}
    });
    assert.ok(Number.isSafeInteger(id) && id>0);
    const route='/actions/runs/'+id;
    function finish(result) {
        fs.appendFileSync(env.GITHUB_OUTPUT,'title=Mac packages '+key+'\nworker='+id+'\nmac='+result+'\n');
        fs.appendFileSync(env.GITHUB_STEP_SUMMARY,'Mac '+id+' '+result+
            ' / '+(result==='built'?'两架构构建成功':'排队超过 15 分钟，两包跳过')+'\n');
    }
    let queuedSince,firstJob,assigned=false;
    for (;;) {
        await delay(15000);
        const {run,job}=await inspect(id,'Mac packages '+key);
        if (!job) {
            assert.ok(!firstJob && Date.now()-Date.parse(run.created_at)<120000);
            continue;
        }
        firstJob??=job.id;
        assert.equal(job.id,firstJob);
        if (run.status==='completed') {
            assert.equal(run.conclusion,'success');
            assert.equal(job.conclusion,'success');
            assert.ok(job.runner_id && job.runner_name);
            return finish('built');
        }
        if (!unassigned(job) || run.status==='in_progress') assigned=true;
        if (job.conclusion && job.conclusion!=='success') throw Error('Mac job did not succeed');
        if (assigned) continue; // The worker's execution timeout applies now.
        assert.ok(['queued','requested','waiting','pending'].includes(run.status));
        queuedSince??=performance.now();
        if (performance.now()-queuedSince<=deadline) continue;
        const fresh=await inspect(id,'Mac packages '+key);
        if (fresh.job.id!==firstJob || !unassigned(fresh.job) || fresh.run.status!=='queued') continue;
        await api(route+'/cancel','POST',undefined,202);
        // A runner may win the cancellation race. Require positive evidence
        // of a cancelled queue entry and no executed steps before omitting Mac.
        for (let i=0;i<24;i++) {
            await delay(5000);
            const final=await inspect(id,'Mac packages '+key);
            if (final.run.status!=='completed') continue;
            assert.equal(final.job.id,firstJob);
            skipped(final);
            return finish('queue-timeout');
        }
        throw Error('Mac cancellation unconfirmed');
    }
}
if (require.main===module) dispatch().catch(e=>{console.error('Mac dispatch or validation failed',e.name);process.exitCode=1;});
module.exports={unassigned,jobName,inspect,skipped};
