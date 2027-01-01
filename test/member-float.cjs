// Isolated SDK fixture only. Drive the actual frameless window using Electron input.
const assert=require('node:assert/strict');
const {BrowserWindow}=require('electron');
const {setTimeout:delay}=require('node:timers/promises');
function find(){return BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/members.html'));}
async function open({tap,wait,click,shot,key}){
    await tap('compactMembers');
    await wait(()=>find()?.isVisible(),'member window visible');
    const win=find(),wc=win.webContents;
    const read=source=>wc.executeJavaScript(source);
    const ready=()=>read("!!document.querySelector('canvas[data-ready]')");
    assert.ok(wc.isAudioMuted());console.log('MEMBER_TOP',win.isAlwaysOnTop(),win.isFocused());
    assert.equal(await read("typeof require+'/'+typeof client+'/'+typeof meeting+'/'+document.querySelectorAll('video,audio').length"),'undefined/undefined/undefined/0');
    const hover=async()=>{
        win.focus();
        wc.sendInputEvent({type:'mouseMove',x:15,y:12});
        await delay(240);
    };
    const dbl=async()=>{
        const [x,y]=await read("(()=>{const r=document.querySelector('.tile').getBoundingClientRect();return [Math.floor(r.x+r.width/2),Math.floor(r.y+r.height/2)]})()");
        for(const clickCount of [1,2])for(const type of ['mouseDown','mouseUp'])wc.sendInputEvent({type,x,y,button:'left',clickCount});
        await delay(260);
    };
    return {win,wc,read,ready,dbl,hover,touch:id=>click(id,wc),key:value=>key(wc,value),
        photo:async name=>{
            assert.ok(await read('document.body.scrollWidth<=innerWidth && document.querySelector("header").scrollWidth<=innerWidth'));
            await shot('members-'+name,wc);
        }};
}
async function basic(api){
    const {page,wait,win:main}=api;
    const v=await open(api);
    await wait(()=>v.read("!!document.querySelector('.tile b')"),'avatar fallback');
    await v.hover();
    await v.photo('avatars');
    await v.touch('mic');
    await wait(()=>page("local.has('audio')&&!busy.size"),'float unmute');
    await v.touch('mic');
    await wait(()=>page("!local.has('audio')&&!busy.size"),'float mute');
    await v.touch('camera');
    await wait(v.ready,'local preview');
    await v.touch('camera');
    await wait(()=>page("!local.size&&!busy.size"),'float camera off');
    await v.touch('layout');
    await wait(()=>v.read('!document.querySelector(".tile")'),'strip');
    if(main.isMinimized())main.restore();
    await wait(()=>!main.isMinimized()&&main.isVisible(),'task switch to meeting');
    main.focus();
    if(require('electron').app.commandLine.hasSwitch('headless')){
        // Headless Ozone has no window manager and may keep both windows focused.
        await v.read("window.dispatchEvent(new Event('blur'))");
    } else {
        await wait(()=>!v.win.isFocused(),'blur');
        assert.ok(v.win.isAlwaysOnTop());
    }
    await delay(280);
    await v.photo('strip');
    assert.ok(await v.read('document.querySelector("nav").hidden'));
    v.win.focus();await delay(170);
    await v.key('Tab');
    await wait(()=>v.read('!document.querySelector("nav").hidden'),'focus tools');
    await v.touch('back');
    await wait(()=>v.win.isDestroyed() && (main.isFocused()||require('electron').app.commandLine.hasSwitch('headless')),'returned');
    assert.ok(await page('!local.size && joined'));
    console.log('MEMBER_CONTROLS_OK');
}
module.exports={basic,open,sample};

function sample(stage,window){
    const metrics=require('electron').app.getAppMetrics();
    // Per-process RSS includes shared pages. Only report private pages if all
    // of our processes exposed smaps, never substitute the working set.
    const member=metrics.findIndex(p=>p.pid===window?.webContents.getOSProcessId());
    const memberWorking=member>=0?Math.round(metrics[member].memory.workingSetSize/1024):undefined;
    let privateMiB,memberPrivate;
    if(process.platform==='linux')try{
        const sizes=metrics.map(p=>{
            const text=require('node:fs').readFileSync('/proc/'+p.pid+'/smaps_rollup','utf8');
            return ['Dirty','Clean'].reduce((sum,k)=>sum+Number(text.match(new RegExp('Private_'+k+': +([0-9]+)'))[1]),0);
        });
        if(member>=0)memberPrivate=Math.round(sizes[member]/1024);
        privateMiB=Math.round(sizes.reduce((a,b)=>a+b,0)/1024);
    }catch{}
    console.log('MEMBER_RESOURCE',stage,JSON.stringify({privateMiB,memberWorking,memberPrivate,
        renderers:metrics.filter(p=>p.type==='Tab').length,
        workingMiB:Math.round(metrics.reduce((sum,p)=>sum+p.memory.workingSetSize,0)/1024)
    }));
}
module.exports.scene=async api=>{
    const {page,wait}=api;
    sample('viewer');
    const v=await open(api);
    // Restore the main window while keeping the member consumer alive.
    api.win.restore();
    api.win.focus();
    await wait(()=>!api.win.isMinimized(),'main with member window');
    await wait(v.ready,'member shared frame');
    await v.hover();
    sample('both',v.win);
    assert.equal(await v.read('document.querySelectorAll(".tile").length'),1);
    await v.dbl();
    await wait(()=>v.read("!!document.getElementById('unpin')"),'pinned');
    await v.photo('pin');
    await v.touch('unpin');
    await v.dbl();
    await v.dbl();
    await wait(()=>v.read("!document.getElementById('unpin') && !document.getElementById('restore') && !!document.querySelector('canvas')"),'unpin keeps tile');
    await v.dbl();
    await v.touch('hideTile');
    await wait(()=>v.read("!!document.getElementById('restore') && !document.querySelector('canvas')"),'hidden tile');
    assert.ok(await page("media.active && local.has('audio') && document.querySelector('#tiles').dataset.layout==='speaker'"));
    await v.touch('restore');
    await wait(v.ready,'restored tile');
    await v.touch('layout');
    assert.equal(await v.read("document.getElementById('layout').textContent"),'姓名条');
    await v.touch('layout');
    await wait(()=>v.read("!document.querySelector('.tile')"),'silent speaker strip');
    await page(`window.talkTimer=setInterval(()=>{
        for(const id of ['sample',conference.myUserId()])conference.eventEmitter.emit(sdk.events.conference.TRACK_AUDIO_LEVEL_CHANGED,id,0.2);
    },100);void 0`);
    await wait(v.ready,'active speaker desktop');
    await wait(()=>v.read("document.getElementById('speakerNames').textContent.includes('小满') && document.getElementById('speakerNames').textContent.includes('小禾')"),'two speakers');
    await v.photo('speaker');
    await page('clearInterval(window.talkTimer);void 0');
    await wait(()=>v.read("!document.querySelector('.tile')"),'speaker expired');
    await v.touch('layout');
    await wait(v.ready,'group again');
    await page(`window.fakePeople=Array.from({length:3},(_,i)=>{
        const c=document.createElement('canvas'),b=c.getContext('2d');
        const id='camera'+i;
        const raw=c.captureStream(10).getVideoTracks()[0];
        const timer=setInterval(()=>{
            b.fillStyle=['#214978','#284953','#74375a'][i];b.fillRect(0,0,300,150);
            b.fillStyle='#eee';b.font='bold 25px sans-serif';b.fillText('CAM 0'+(i+1),95,80);
        },100);
        const t={isLocal:()=>false,getType:()=>'video',getParticipantId:()=>id,
            getSourceName:()=>id+'-v0',getVideoType:()=>'camera',getTrack:()=>raw,
            attach:el=>{el.srcObject=new MediaStream([raw]);},detach:()=>{},on:()=>{},isMuted:()=>false};
        addRemote(t);tile(id,['小林','小齐','小陶'][i]);
        return ()=>{clearInterval(timer);removeRemote(t);raw.stop();tiles.get(id).remove();tiles.delete(id);};
    });media.roster();void 0`);
    v.win.setContentSize(600,420);
    await wait(()=>v.read("document.querySelectorAll('canvas[data-ready]').length===4"),'grid 4');
    await v.photo('grid');
    v.win.setContentSize(340,196);
    await wait(()=>v.read("document.querySelectorAll('.tile').length===1"),'narrow grid');
    await v.photo('narrow');
    await page('window.fakePeople.forEach(f=>f());media.roster();void 0');
    await wait(v.ready,'unbound extras');
    console.log('MEMBER_LAYOUT_OK');
    return v;
};

module.exports.crash=async(v,{wait,page})=>{
    await wait(()=>v.read('!!document.querySelector(".tile")'),'member ready before crash');
    v.wc.once('render-process-gone',()=>console.log('MEMBER_PROCESS_GONE'));
    v.wc.forcefullyCrashRenderer();
    await wait(()=>v.win.isDestroyed(),'crashed window destroyed');
    await wait(()=>page("!local.size&&joined&&$('compactMembers').getAttribute('aria-pressed')==='false'"),'crash releases frame consumer');
};
