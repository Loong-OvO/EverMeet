const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

function developmentBuild(env) {
    const { GITHUB_SHA:plusCommit, GITHUB_REF_NAME:plusBranch, PLUS_BUILD_TIME:plusBuildTime } = env;
    if (env.GITHUB_ACTIONS !== 'true' || !/^[0-9a-f]{40}$/.test(plusCommit)
        || !plusBranch || /[\x00-\x1f\x7f]/.test(plusBranch)
        || !Number.isFinite(Date.parse(plusBuildTime)) || new Date(plusBuildTime).toISOString() !== plusBuildTime) {
        throw Error('Invalid development build metadata');
    }
    const platform = { Linux:'linux', Windows:'windows' }[env.RUNNER_OS];
    if (!['linux','windows'].includes(platform)) throw Error('Unsupported build platform');
    const artifact = 'EverMeet-DEV-' + plusCommit.slice(0,7) + '-' + platform + '-x64';
    return {
        artifact,
        filename:artifact + (platform === 'linux' ? '.AppImage' : '.exe'),
        metadata:{ plusBuild:'ci', plusCommit, plusBranch, plusBuildTime }
    };
}

function verify(env) {
    const { extractFile } = require('@electron/asar');
    const { filename, metadata } = developmentBuild(env);
    assert.equal(filename,env.PLUS_PACKAGE);
    assert.ok(fs.statSync(path.join('dist',filename)).size > 0);
    const dir = env.RUNNER_OS === 'Linux' ? 'linux-unpacked' : 'win-unpacked';
    const archive = path.join('dist',dir,'resources','app.asar');
    const pkg = JSON.parse(extractFile(archive,'package.json').toString());
    const original = require('../package.json');
    for (const [key,value] of Object.entries(metadata)) assert.ok(pkg[key] === value,'Mismatch: '+key);
    assert.equal(pkg.version,original.version);
    assert.equal(pkg.name,'evermeet');
    assert.equal(pkg.productName,'EverMeet');
    assert.equal(pkg.license,'Apache-2.0');
    const root = path.join('dist',dir);
    const binary = env.RUNNER_OS === 'Linux' ? 'evermeet' : 'EverMeet.exe';
    for (const name of [binary,'LICENSE.electron.txt','LICENSES.chromium.html']) {
        assert.ok(fs.statSync(path.join(root,name)).size > 0);
    }
    const { extraResources } = require('js-yaml').load(fs.readFileSync('electron-builder.yml','utf8'));
    for (const {from,to} of extraResources) {
        const source = fs.readFileSync(from);
        assert.ok(source.length && source.equals(fs.readFileSync(path.join(root,'resources',to))),to);
    }
    verifyAssets(archive);
}

function verifyAssets(archive, root = '.') {
    const { extractFile } = require('@electron/asar');
    // ASAR 3 splits archive directories on path.sep, even on Windows.
    for (const file of ['app/ui-dist/home.js','app/ui-dist/meeting.js','app/ui-dist/viewer.js','app/ui-dist/common.css',
        'app/sdk/vendor/dist/umd/lib-jitsi-meet.min.js','app/assets/jitsi/welcome-background.png']) {
        const original = fs.readFileSync(path.join(root,file));
        const packed = extractFile(archive,path.normalize(file));
        assert.ok(original.length && original.equals(packed),'Asset mismatch: '+file);
    }
}

if (require.main === module) {
    const env = process.env;
    if (process.argv[2] === 'prepare') {
        const time = new Date().toISOString();
        const { artifact, filename } = developmentBuild({...env,PLUS_BUILD_TIME:time});
        // Only generated values enter Actions command files. The branch stays in Node.
        fs.appendFileSync(env.GITHUB_ENV,'PLUS_BUILD_TIME='+time+'\nPLUS_PACKAGE='+filename+'\n');
        fs.appendFileSync(env.GITHUB_OUTPUT,'artifact='+artifact+'\n');
    } else if (process.argv[2] === 'verify') {
        verify(env);
    } else throw Error('Expected prepare or verify');
}

module.exports = { developmentBuild, verifyAssets };
