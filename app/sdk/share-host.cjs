const {app} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const {preferences} = require('../share-audio.js');
const {randomUUID} = require('node:crypto');
const {broker,installDisplay} = require('../capture/display.cjs');
const {profile,systemSession} = require('../capture/session.cjs');
const {capability} = require('../capture/audio.cjs');
const {transport} = require('./transport.cjs');
const sender = require('../capture/sender.cjs');
const {bindings} = require('../control.cjs');

// Only bundled, origin-independent helpers are served to the SDK main frame.
const library = [installDisplay,sender,bindings].map(fn=>fn.toString()).join('\n');
function install({wc,panel,local,target,name,trusted,enabled,fixture,signal}) {
    const electron = require('electron');
    const devices = fixture ? fixture.capture : electron;
    let current;
    const valid = () => current && !signal.aborted && !wc.isDestroyed() && enabled() && trusted(wc.mainFrame);
    function stop(message) {
        const old = current;
        if (!old) return;
        current = undefined;
        old.abort.abort();
        old.audio?.stop();
        picker?.stop();
        if (message && !wc.isDestroyed()) wc.send('sdk-share-ended',old.id,message);
    }
    const picker = devices && broker({wc,win:panel,origin:local,site:target.origin,
        allowed:()=>Boolean(valid() && current.options.video),
        report:message=>stop(message),ended:message=>stop(message || '整屏采集已停止。')},devices);
    signal.addEventListener('abort',()=>stop(),{once:true});
    wc.ipc.handle('sdk-share',(event,command,data)=>{
        if (!trusted(event.senderFrame) || !enabled() || !devices) return false;
        const file = path.join(app.getPath('userData'),'sdk-sound.json');
        if (command === 'info') {
            let sound;
            try { sound = preferences(JSON.parse(fs.readFileSync(file,'utf8'))); } catch {}
            return {...(fixture ? fixture.info() : capability()),sound};
        }
        if (command === 'quality') {
            try {
                const tmp = file+'.'+randomUUID();
                fs.writeFileSync(tmp,JSON.stringify(preferences(data)),{flag:'wx',mode:0o600});
                fs.renameSync(tmp,file);
                return true;
            } catch { return false; }
        }
        if (command === 'start') {
            if (current || !data || data.tone || typeof data.independent !== 'boolean') return false;
            let options;
            try { options = profile(data); } catch { return false; }
            if (options.systemAudio && !(fixture ? fixture.info() : capability()).available) return false;
            const abort = new AbortController();
            const id = randomUUID();
            current = {id,options,abort};
            if (data.independent) current.pipe = transport(target,name,abort.signal,fixture?.guestPost);
            if (options.video) picker.arm(options);
            return {id,options};
        }
        if (!valid() || current.id !== data) return false;
        if (command === 'stop') { stop(); return true; }
        if (command !== 'sound' || !current.options.systemAudio || current.audio
            || (current.options.video && !picker.live)) return false;
        const share = current;
        share.audio = systemSession({wc,win:panel,origin:local,site:target.origin,
            valid:()=>valid() && current === share, channelId:share.id,
            failed:message=>{if (current === share) stop(message);}},devices,fixture?.pcm);
        return true;
    });
    async function post(req) {
        const share = current;
        if (valid() && share.pipe && new URL(req.url).pathname === '/share-bind/'+share.id && !new URL(req.url).search) {
            try { return await share.pipe.post(Buffer.from(await req.arrayBuffer())); }
            catch { if (current === share) stop('共享连接失败，请重新开启。'); }
        }
        return new Response(null,{status:403});
    }
    return {post,stop};
}
module.exports = {install,library};
