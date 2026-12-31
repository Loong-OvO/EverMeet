const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const original = require('../package.json');

function developmentBuild(env) {
    const channel = env.PLUS_CHANNEL ?? 'dev';
    const preview = channel === 'preview';
    if (channel !== 'dev' && !preview) throw Error('Invalid build channel');
    if (preview && (env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || env.GITHUB_REF_TYPE !== 'branch'
        || !['dev','main'].includes(env.GITHUB_REF_NAME))) throw Error('Invalid preview trigger');
    const version = preview ? '1.0.0-preview.1' : original.version;
    const { GITHUB_SHA:plusCommit, GITHUB_REF_NAME:plusBranch, PLUS_BUILD_TIME:plusBuildTime } = env;
    if (env.GITHUB_ACTIONS !== 'true' || (env.RUNNER_ARCH !== undefined && env.RUNNER_ARCH !== 'X64')
        || typeof plusCommit !== 'string' || !/^[0-9a-f]{40}$/.test(plusCommit)
        || typeof plusBranch !== 'string' || !plusBranch || /[\x00-\x1f\x7f]/.test(plusBranch)
        || !Number.isFinite(Date.parse(plusBuildTime)) || new Date(plusBuildTime).toISOString() !== plusBuildTime) {
        throw Error('Invalid development build metadata');
    }
    const platform = { Linux:'linux', Windows:'windows' }[env.RUNNER_OS];
    if (!['linux','windows'].includes(platform)) throw Error('Unsupported build platform');
    const label = preview ? version : 'DEV-' + plusCommit.slice(0,7);
    const artifact = 'EverMeet-' + label + '-' + platform + '-x64';
    return {
        artifact, version, label, channel,
        filename:artifact + (platform === 'linux' ? '.AppImage' : '.exe'),
        metadata:{ plusBuild:'ci', plusChannel:channel, plusCommit, plusBranch, plusBuildTime }
    };
}

function verifyMetadata(pkg,{metadata,version}) {
    for (const [key,value] of Object.entries(metadata)) assert.ok(pkg[key] === value,'Mismatch: '+key);
    assert.equal(pkg.version,version);
    assert.equal(pkg.name,'evermeet');
    assert.equal(pkg.productName,'EverMeet');
    assert.equal(pkg.license,'Apache-2.0');
}

function digest(filename) {
    return require('node:crypto').createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
}

function checksum(env,write=false,dir='dist') {
    const {filename} = developmentBuild(env);
    assert.equal(env.PLUS_PACKAGE,filename);
    const list = path.join(dir,'SHA256-'+env.RUNNER_OS.toLowerCase()+'.txt');
    const line = digest(path.join(dir,filename))+'  '+filename+'\n';
    if (write) fs.writeFileSync(list,line,{flag:'wx'});
    assert.equal(fs.readFileSync(list,'utf8'),line,'Invalid SHA256 manifest or changed installer');
}

function verify(env) {
    const { extractFile } = require('@electron/asar');
    const build = developmentBuild(env);
    assert.equal(build.filename,env.PLUS_PACKAGE);
    assert.equal(build.version,env.EVERMEET_EXPECTED_VERSION);
    assert.equal(build.label,env.EVERMEET_EXPECTED_LABEL);
    assert.ok(fs.statSync(path.join('dist',build.filename)).size > 0);
    const dir = env.RUNNER_OS === 'Linux' ? 'linux-unpacked' : 'win-unpacked';
    const archive = path.join('dist',dir,'resources','app.asar');
    verifyMetadata(JSON.parse(extractFile(archive,'package.json').toString()),build);
    const root = path.join('dist',dir);
    const binary = env.RUNNER_OS === 'Linux' ? 'evermeet' : 'EverMeet.exe';
    for (const name of [binary,'LICENSE.electron.txt','LICENSES.chromium.html']) {
        assert.ok(fs.statSync(path.join(root,name)).size > 0);
    }
    const { extraResources, win } = require('js-yaml').load(fs.readFileSync('electron-builder.yml','utf8'));
    for (const {from,to} of extraResources.concat(env.RUNNER_OS==='Windows'?win.extraResources:[])) {
        const source = fs.readFileSync(from);
        assert.ok(source.length && source.equals(fs.readFileSync(path.join(root,'resources',to))),to);
    }
    verifyAssets(archive);
    checksum(env,true);
}

function verifyAssets(archive, root = '.') {
    const { extractFile } = require('@electron/asar');
    // ASAR 3 splits archive directories on path.sep, even on Windows.
    for (const file of ['app/ui-dist/home.js','app/ui-dist/meeting.js','app/ui-dist/viewer.js','app/ui-dist/floating.js','app/ui-dist/common.css',
        'app/sdk/vendor/dist/umd/lib-jitsi-meet.min.js','app/assets/jitsi/welcome-background.png']) {
        const original = fs.readFileSync(path.join(root,file));
        const packed = extractFile(archive,path.normalize(file));
        assert.ok(original.length && original.equals(packed),'Asset mismatch: '+file);
    }
}

if (require.main === module) {
    const env = process.env;
    if (process.argv[2] === 'prepare') {
        const head = require('node:child_process').execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
        assert.equal(head,env.GITHUB_SHA,'Checkout differs from workflow commit');
        const time = new Date().toISOString();
        const { artifact, filename, version, label, channel } = developmentBuild({...env,PLUS_BUILD_TIME:time});
        // Only generated values enter Actions command files. The branch stays in Node.
        fs.appendFileSync(env.GITHUB_ENV,'PLUS_CHANNEL='+channel+'\nPLUS_BUILD_TIME='+time
            +'\nPLUS_PACKAGE='+filename+'\nEVERMEET_EXPECTED_VERSION='+version
            +'\nEVERMEET_EXPECTED_LABEL='+label+'\n');
        fs.appendFileSync(env.GITHUB_OUTPUT,'artifact='+artifact+'\n');
    } else if (process.argv[2] === 'verify') {
        verify(env);
    } else if (process.argv[2] === 'checksum') {
        checksum(env);
    } else throw Error('Expected prepare, verify or checksum');
}

module.exports = { developmentBuild, verifyAssets, verifyMetadata, checksum };
