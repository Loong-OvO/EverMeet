const assert = require('node:assert/strict');
const fs = require('node:fs');

function plan(channel,tag,env,publish=false) {
    const {GITHUB_SHA:sha,GITHUB_EVENT_NAME:event,GITHUB_REF:ref,GITHUB_REF_TYPE:type}=env;
    assert.match(sha,/^[a-f0-9]{40}$/);
    assert.equal(type,'branch');
    assert.equal(ref,'refs/heads/'+env.GITHUB_REF_NAME);
    assert.ok(event==='workflow_dispatch' || event==='push');
    assert.ok(['dev','preview','stable'].includes(channel));
    if (channel==='dev') {
        assert.ok(!tag && !publish && (event==='workflow_dispatch' || ref==='refs/heads/main'));
        return {channel,tag:'',extra:false,version:require('../package.json').version};
    }
    assert.equal(event,'workflow_dispatch');
    assert.equal(typeof tag,'string');
    assert.equal(env.GITHUB_RUN_ATTEMPT,'1');
    assert.equal(ref,'refs/heads/main');
    assert.equal(env.GITHUB_REF_NAME,'main');
    // Keep the Windows version fields and the diagnostics allowlist representable.
    const match=/^v(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})(?:-preview\.([1-9]\d{0,5}))?$/.exec(tag);
    assert.ok(match && match[0]===tag && match.slice(1,4).every(n=>Number(n)<=65535));
    assert.ok(!match[4] || Number(match[4])<=65535);
    assert.equal(channel,match[4]?'preview':'stable');
    assert.notEqual(tag,'v1.0.0-preview.1');
    return {channel,tag,version:tag.slice(1),extra:tag!=='v1.0.0'};
}

if (require.main===module) {
    const env=process.env;
    assert.equal(require('node:child_process').execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),env.GITHUB_SHA);
    const p=plan(env.PLUS_CHANNEL,env.RELEASE_TAG,env,env.PUBLISH==='true');
    if(p.extra) fs.appendFileSync(env.GITHUB_STEP_SUMMARY,
        'Mac ZIP: ad hoc only, no Developer ID or notarization. Windows ARM64 and Mac lack system audio. Linux needs FUSE 2 and native PipeWire tools.\n'+
        'Mac 只有临时签名，缺少开发者签名及公证。Windows ARM64 和 Mac 无系统声共享。Linux 依赖 FUSE 2 和原生 PipeWire 工具。\n');
    fs.appendFileSync(env.GITHUB_OUTPUT,'extra='+p.extra+'\n');
    fs.appendFileSync(env.GITHUB_STEP_SUMMARY,'### '+(p.tag||'DEV')+' '+env.GITHUB_SHA+'\n'+
        (p.extra?'Non-primary ARM64 and Mac packages have light checks only and may have various issues. Both Macs skip only after 15 minutes unassigned. 非主平台仅轻测，可能有各种问题。Mac 等待分配超过 15 分钟才跳过两包。':'Primary Windows and Linux x64 / 主平台双端')+'\n');
}
module.exports={plan};
