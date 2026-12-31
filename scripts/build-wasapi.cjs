// Use the inbox .NET Framework x64 compiler. No runtime source evaluation.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

if (process.platform !== 'win32') process.exit(0);
if (process.arch !== 'x64') throw Error('Windows x64 required');
const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const directory = path.resolve(__dirname, '../out/native');
const helper = path.join(directory, 'PlusLoopback.exe');
fs.mkdirSync(directory, {recursive:true});
execFileSync(compiler, [
    '/nologo', '/target:exe', '/platform:x64', '/optimize+', '/out:' + helper,
    path.resolve(__dirname, '../app/capture/windows.cs')
], { stdio:'inherit', cwd:directory, env:{ ...process.env, TEMP:directory, TMP:directory } });
execFileSync(helper, ['--check'], { stdio:'inherit', timeout:10000 });
