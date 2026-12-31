// Same release and SHA-512 as jitsi-meet 4e71bbc (package-lock.json).
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const tar = require('tar');
const release = 'v2289.0.0+5bb26c94';
const integrity = '4JvewgeSOmHtaP78BIkjspBIxDU9lHPEAPWny+ZkfcZMalJWehj5tHVKU1jzufMMhdmtiBOOGHuuUDzi1FgQTg==';
const archive = path.resolve(__dirname,'../out/sdk.tgz');
const cwd = path.resolve(__dirname,'../app/sdk/vendor');

async function install() {
    await fs.mkdir(path.dirname(archive),{ recursive:true });
    let bytes = await fs.readFile(archive).catch(() => null);
    if (!bytes) {
        const response = await fetch('https://github.com/jitsi/lib-jitsi-meet/releases/download/'+release+'/lib-jitsi-meet.tgz',
            { signal:AbortSignal.timeout(90000) });
        if (!response.ok) throw Error('SDK download failed');
        bytes = Buffer.from(await response.arrayBuffer());
    }
    if (createHash('sha512').update(bytes).digest('base64') !== integrity) throw Error('Unexpected SDK checksum');
    await fs.writeFile(archive,bytes);
    await fs.mkdir(cwd,{ recursive:true });
    await tar.x({ file:archive, cwd, strict:true, strip:1 },[
        'package/LICENSE','package/dist/umd/lib-jitsi-meet.min.js','package/dist/umd/lib-jitsi-meet.min.js.LICENSE.txt'
    ]);
}
install().catch(error => { console.error('SDK setup failed',error.message); process.exitCode = 1; });
