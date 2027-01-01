const fs=require('node:fs');
const path=require('node:path');
const {execFileSync:exec}=require('node:child_process');
const assert=require('node:assert/strict');
const env=process.env;
const [platform,arch]=env.PLUS_TARGET.split('-');
const config=require('js-yaml').load(fs.readFileSync('electron-builder.yml','utf8'));
const target={macos:['--mac','zip'],linux:['--linux','AppImage'],windows:['--win','nsis']}[platform];
if (platform==='windows') {
    assert.equal(arch,'arm64');
    delete config.win.extraResources;
}
if (platform==='macos') config.mac={identity:'-',notarize:false};
config.artifactName=env.PLUS_PACKAGE;
config.extraMetadata={version:env.EVERMEET_EXPECTED_VERSION};
const file=path.resolve('out/secondary.json');
fs.mkdirSync(path.dirname(file),{recursive:true});
fs.writeFileSync(file,JSON.stringify(config));
exec(process.execPath,[require.resolve('electron-builder/cli.js'),...target,'--'+arch,'--publish','never','--config',file],
    {stdio:'inherit',env:{...env,CSC_IDENTITY_AUTO_DISCOVERY:'false'}});

// Compare the payload inside the distribution with the checked staging tree.
const image=path.resolve('dist',env.PLUS_PACKAGE);
const unpacked=path.resolve('dist/check-'+env.PLUS_TARGET);
fs.mkdirSync(unpacked);
const run=(bin,...args)=>exec(bin,args,{cwd:unpacked,stdio:'inherit'});
const same=(a,b)=>assert.equal(require('node:crypto').hash('sha256',fs.readFileSync(a)),
    require('node:crypto').hash('sha256',fs.readFileSync(b)));
if (platform==='linux') {
    const tools=fs.readdirSync('out').filter(name=>name.startsWith('appimage-') &&
        fs.existsSync(path.join('out',name,'runtime-arm64')));
    assert.equal(tools.length,1);
    const squash=fs.statSync(path.join('out',tools[0],'runtime-arm64')).size;
    assert.ok(squash>0);
    run('unsquashfs','-no-progress','-offset',String(squash),image,'evermeet','resources/app.asar');
    for (const item of ['evermeet','resources/app.asar']) same('dist/linux-arm64-unpacked/'+item,path.join(unpacked,'squashfs-root',item));
} else if (platform==='windows') {
    run('7z','x','-y',image,'-r','*arm64*.7z');
    const archives=fs.readdirSync(unpacked,{recursive:true}).filter(name=>name.endsWith('.7z'));
    assert.equal(archives.length,1);
    run('7z','x','-y',archives[0],'EverMeet.exe','resources/app.asar');
    for (const item of ['EverMeet.exe','resources/app.asar']) same('dist/win-arm64-unpacked/'+item,path.join(unpacked,item));
} else {
    run('ditto','-x','-k',image,'.');
    run('codesign','--verify','--deep','--strict','EverMeet.app');
    for (const item of ['MacOS/EverMeet','Resources/app.asar']) {
        const relative='EverMeet.app/Contents/'+item;
        same('dist/'+(arch==='arm64'?'mac-arm64':'mac')+'/'+relative,path.join(unpacked,relative));
    }
}
