const fs = require('node:fs');
const path = require('node:path');
const {buildSync} = require('esbuild');
const outdir = 'app/ui-dist';
const {metafile} = buildSync({
    entryPoints:['frontend/home.tsx','frontend/common.css','frontend/viewer.tsx','frontend/floating.tsx','frontend/meeting.tsx'], external:['electron'], bundle:true, minify:true, metafile:true,
    outdir, target:'chrome138', legalComments:'inline', define:{'process.env.NODE_ENV':'"production"'}
});
// Collect the licenses of the actual bundled modules, including transitive imports.
const packages = new Set();
for (const [file,info] of Object.entries(metafile.outputs)) {
    console.log(file,info.bytes,'bytes');
    for (const source of Object.keys(info.inputs)) {
        const match = source.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//);
        if (match) packages.add(match[1]);
    }
}
const notices = [...packages].sort().map(dir=>{
    const {name,version,license} = JSON.parse(fs.readFileSync(path.join(dir,'package.json')));
    const files = fs.readdirSync(dir).filter(s=>/^(license|notice)(\.(txt|md))?$/i.test(s));
    if (!files.length || !['MIT','BSD-3-Clause'].includes(license)) throw Error('Review UI license: '+name+' '+license);
    return [name+' '+version+' ('+license+')', ...files.map(s=>fs.readFileSync(path.join(dir,s),'utf8').trim())].join('\n');
});
fs.writeFileSync(path.join(outdir,'NOTICES.txt'),notices.join('\n\n')+'\n');
