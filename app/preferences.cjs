// Only these presentation preferences may cross the two trusted main frames.
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const schema = {
    language:['zh','en'], layout:['grid','speaker','single'],
    quality:['balanced','document','cinema','game'], mirror:[true,false],
    keys:[true,false], notify:[true,false]
};
function clean(input) {
    return Object.fromEntries(Object.entries(schema).map(([key,values])=>
        [key,values.includes(input?.[key]) ? input[key] : values[0]]));
}
function soundPreference(next) {
    const file=path.join(require('electron').app.getPath('userData'),'sdk-sound.json');
    const {preferences}=require('./share-audio.js');
    if (next===undefined) {
        try { return preferences(JSON.parse(fs.readFileSync(file,'utf8'))); }
        catch { return preferences(); }
    }
    const value=preferences(next);
    try {
        const tmp=file+'.'+randomUUID();
        fs.writeFileSync(tmp,JSON.stringify(value),{flag:'wx',mode:0o600});
        fs.renameSync(tmp,file);
        return value;
    } catch { return null; }
}
function install(wc,trusted,{home=false}={}) {
    if (home) wc.ipc.handle('ui-sound',(event,next)=>trusted(event.senderFrame)?soundPreference(next):null);
    const file = path.join(require('electron').app.getPath('userData'),'appearance.json');
    wc.ipc.handle('ui-preference',(event,key,value)=>{
        if (!trusted(event.senderFrame)) return null;
        let data;
        try { data=JSON.parse(fs.readFileSync(file,'utf8')); } catch {}
        const prefs=clean(data);
        if (key===undefined) return prefs;
        if (key==='resetView' && value===undefined) {
            for (const name of ['mirror','quality','layout']) prefs[name]=schema[name][0];
        } else {
            if (typeof key!=='string' || !Object.hasOwn(schema,key) || !schema[key].includes(value)) return null;
            prefs[key]=value;
        }
        const tmp=file+'.'+randomUUID();
        try {
            fs.writeFileSync(tmp,JSON.stringify(prefs),{mode:0o600,flag:'wx'});
            fs.renameSync(tmp,file);
            return prefs;
        } catch {return null;}
    });
}
module.exports={clean,install,soundPreference};
