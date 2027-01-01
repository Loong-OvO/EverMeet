const assert=require('node:assert/strict');
const fs=require('node:fs');
const {hash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {api,mainHead,checkRun}=require('./actions-api.cjs');
const {plan}=require('./release-plan.cjs');
const env=process.env;
const sha256=bytes=>hash('sha256',bytes);

function packages({extra,version},mac) {
    assert.ok(extra ? ['built','queue-timeout'].includes(mac) : mac==='omitted');
    const targets=['linux-x64','windows-x64'];
    if (extra) targets.push('linux-arm64','windows-arm64');
    if (mac==='built') targets.push('macos-x64','macos-arm64');
    return targets.map(target=>{
        const [os,arch]=target.split('-');
        const name='EverMeet-'+version+'-'+target;
        return {name,filename:name+{windows:'.exe',linux:'.AppImage',macos:'.zip'}[os],
            checksum:'SHA256-'+(arch==='x64' && os!=='macos'?os:target)+'.txt'};
    });
}

function notes(p,mac){
    const lines=['EverMeet '+p.tag,'','Source / 源码 '+env.GITHUB_SHA,
        'Primary / 主平台 Windows x64 NSIS, Linux x64 AppImage. Unsigned / 未签名。'];
    if (p.extra) lines.push(
        'Non-primary Windows ARM64, Linux ARM64 and macOS Intel / Apple Silicon receive light checks only. Various problems are possible.',
        'Windows ARM64、Linux ARM64、macOS Intel 和 Apple Silicon 为非主要版本，仅轻测，可能有各种问题。',
        'No system audio sharing on Windows ARM64 or Mac. Linux requires FUSE 2 and native PipeWire tools for audio. Mac ZIPs use ad hoc signing only, without Developer ID or notarization. Gatekeeper may block launch.',
        'Windows ARM64 和 Mac 无系统声共享。Linux 需 FUSE 2，系统声依赖原生 PipeWire 工具。Mac ZIP 仅临时签名，缺少开发者签名和公证，可能被系统阻止。',
        mac==='built'?'Both Mac packages included / 包含两个 Mac 包。':'Both Mac packages skipped after 15 minutes unassigned / Mac 排队超过 15 分钟，两包已跳过。');
    return lines.join('\n');
}

async function collect(run,expected,files){
    const {total_count,artifacts}=await api('/actions/runs/'+run+'/artifacts?per_page=100');
    assert.equal(total_count,expected.length);
    assert.equal(artifacts.length,expected.length);
    for(const {name,filename,checksum} of expected){
        const item=artifacts.find(a=>a.name===name);
        assert.ok(item && !item.expired && item.size_in_bytes>0 && item.size_in_bytes<600000000);
        assert.equal(item.workflow_run.id,run);
        assert.equal(item.workflow_run.head_branch,'main');
        assert.equal(item.workflow_run.head_sha,env.GITHUB_SHA);
        assert.ok(Number.isSafeInteger(item.id));
        // Only read the two literal members. Never unpack paths or run a payload.
        const zip='incoming/'+name+'.artifact.zip';
        const response=await fetch(env.GITHUB_API_URL+'/repos/'+env.GITHUB_REPOSITORY+'/actions/artifacts/'+item.id+'/zip',{
            headers:{Authorization:'Bearer '+env.GH_TOKEN},signal:AbortSignal.timeout(120000)
        });
        assert.equal(response.status,200);
        assert.ok(response.url.startsWith('https://'));
        const bytes=Buffer.from(await response.arrayBuffer());
        assert.equal('sha256:'+sha256(bytes),item.digest);
        fs.writeFileSync(zip,bytes,{flag:'wx'});
        const members=execFileSync('/usr/bin/unzip',['-Z1',zip],{env:{LANG:'C'},encoding:'utf8'}).trimEnd().split('\n');
        assert.deepEqual(members.sort(),[filename,checksum].sort());
        const read=file=>execFileSync('/usr/bin/unzip',['-p',zip,file],{env:{LANG:'C'},maxBuffer:file===checksum?256:600000000});
        const installer=read(filename);
        assert.ok(installer.length);
        const line=sha256(installer)+'  '+filename+'\n';
        assert.equal(read(checksum).toString(),line);
        fs.writeFileSync('incoming/'+filename,installer,{flag:'wx'});
        files.set(filename,line);
    }
}
async function unused(tag) {
    const refs=await api('/git/matching-refs/tags/'+tag);
    assert.ok(!refs.some(ref=>ref.ref==='refs/tags/'+tag));
    for (let page=1; ;page++){
        const releases=await api('/releases?per_page=100&page='+page);
        assert.ok(!releases.some(r=>r.tag_name===tag),'Release or draft exists');
        if (releases.length<100) break;
    }
}
async function publish(p,mac,files) {
    const tag=p.tag;
    const prerelease=p.channel==='preview';
    await mainHead();
    await unused(tag);
    if (tag==='v1.1.0-preview.1') {
        const first=await api('/git/ref/tags/v1.0.0');
        assert.equal(first.object.type,'commit');
        assert.equal(first.object.sha,env.GITHUB_SHA);
    }
    const draft=await api('/releases','POST',{tag_name:tag,target_commitish:env.GITHUB_SHA,
        name:'EverMeet '+tag,body:notes(p,mac),draft:true,prerelease,make_latest:'false'},201);
    assert.ok(draft.draft && draft.tag_name===tag && draft.target_commitish===env.GITHUB_SHA);
    assert.ok(Number.isSafeInteger(draft.id) && draft.id>0);
    const route='/releases/'+draft.id;
    const upload=new URL(draft.upload_url.split('{')[0]);
    assert.equal(upload.origin,'https://uploads.github.com');
    assert.equal(upload.pathname,'/repos/'+env.GITHUB_REPOSITORY+route+'/assets');
    const manifest=[...files.values()].join('');
    fs.writeFileSync('incoming/SHA256SUMS',manifest,{flag:'wx'});
    files.set('SHA256SUMS',sha256(manifest));
    const ids=new Set();
    function verify(asset) {
        assert.equal(asset.state,'uploaded');
        assert.equal(asset.digest,'sha256:'+files.get(asset.name).slice(0,64));
        assert.equal(asset.size,fs.statSync('incoming/'+asset.name).size);
    }
    for (const name of files.keys()) {
        upload.searchParams.set('name',name);
        const response=await fetch(upload,{method:'POST',redirect:'error',signal:AbortSignal.timeout(180000),
            headers:{Authorization:'Bearer '+env.GH_TOKEN,'Content-Type':'application/octet-stream'},
            body:fs.readFileSync('incoming/'+name)});
        assert.equal(response.status,201);
        const asset=await response.json();
        assert.equal(asset.name,name);
        verify(asset);
        ids.add(asset.id);
    }
    const ready=await api(route);
    assert.equal(ready.prerelease,prerelease);
    assert.ok(ready.draft && ready.tag_name===tag && ready.target_commitish===env.GITHUB_SHA);
    assert.equal(ready.assets.length,files.size);
    assert.equal(ready.name,draft.name);
    for (const asset of ready.assets) {
        assert.ok(ids.delete(asset.id));
        verify(asset);
    }
    assert.equal(ids.size,0);
    assert.equal(ready.body.replaceAll('\r\n','\n'),notes(p,mac));
    await mainHead();
    // Atomic create only. Never update or delete a ref, even on partial failure.
    const ref='refs/tags/'+tag;
    const created=await api('/git/refs','POST',{ref,sha:env.GITHUB_SHA},201);
    assert.equal(created.ref,ref);
    assert.equal(created.object.sha,env.GITHUB_SHA);
    assert.equal((await api('/git/ref/tags/'+tag)).object.sha,env.GITHUB_SHA);
    const live=await api(route,'PATCH',{draft:false,prerelease,make_latest:prerelease?'false':'true'});
    assert.ok(!live.draft && live.prerelease===prerelease && live.tag_name===tag);
    fs.appendFileSync(env.GITHUB_STEP_SUMMARY,prerelease?'\nPre-release / 预览版，保留 Latest。\n':'\nLatest / 已设为最新正式版。\n');
}
async function run(){
    assert.ok(['true','false'].includes(env.PUBLISH));
    const p=plan(env.PLUS_CHANNEL,env.RELEASE_TAG,env,env.PUBLISH==='true');
    assert.ok(p.tag);
    await mainHead();
    const parent=Number(env.GITHUB_RUN_ID);
    checkRun(await api('/actions/runs/'+parent),parent,'preview.yml');
    const mac=env.MAC_RESULT;
    const expected=packages(p,mac);
    const files=new Map();
    fs.mkdirSync('incoming');
    await collect(parent,expected.filter(a=>!a.name.includes('-macos-')),files);
    if (p.extra) {
        assert.match(env.MAC_TITLE,/^Mac packages [a-f0-9-]{36}$/);
        assert.match(env.MAC_RUN,/^[1-9]\d+$/);
        const worker=Number(env.MAC_RUN);
        const {inspect,skipped}=require('./mac-queue.cjs');
        const child=await inspect(worker,env.MAC_TITLE);
        if (mac==='built') {
            assert.equal(child.run.conclusion,'success');
            assert.equal(child.job.conclusion,'success');
            assert.ok(child.job.runner_id && child.job.runner_name);
            await collect(worker,expected.filter(a=>a.name.includes('-macos-')),files);
        } else {
            skipped(child);
            assert.equal((await api('/actions/runs/'+worker+'/artifacts')).total_count,0);
        }
    }
    assert.equal(files.size,expected.length);
    fs.appendFileSync(env.GITHUB_STEP_SUMMARY,notes(p,mac)+'\n\n'+[...files.keys()].join('\n\n')+'\n');
    if (env.PUBLISH==='true') await publish(p,mac,files);
    else fs.appendFileSync(env.GITHUB_STEP_SUMMARY,'\nBuild only / 仅构建，已核验全部文件。\n');
}
if (require.main===module) run().catch(e=>{console.error('Release verification or publication failed',e.name);process.exitCode=1;});
module.exports={packages,notes,run};
