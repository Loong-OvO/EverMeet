const {BrowserWindow}=require('electron');
const {setTimeout:delay}=require('node:timers/promises');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {player,isolated}=require('./pw-graph.cjs');
const {capture}=require('../app/capture/audio.cjs');

module.exports=async({win,key,view,page,wait,click,shot,scenario})=>{
    isolated();
    const wc=view(),tap=id=>click(id,wc);
    let pcm=[],speaker;
    const codes=[];
    require('./sdk-electron.cjs').fixture.pcm=opts=>capture({...opts,
        trace(code,message){
            codes.push(code);
            assert.ok(!/DemoA|DemoB|MicMarker/.test(message));
            console.log('PW_EVENT',code,message||'');
            opts.trace(code,message);
        },
        send(frame){
            if (pcm.length<60) pcm.push(frame);
            opts.send(frame);
        }
    });
    const change=async name=>{
        const command=process.env.HOME+'/command';
        fs.writeFileSync(command,name);
        await wait(()=>!fs.existsSync(command),'source change');
        await delay(550);
    };
    const graph=()=>JSON.parse(execFileSync('pw-dump',{encoding:'utf8'})).map(n=>n.info?.props||{});
    const taps=()=>graph().filter(p=>p['media.class']==='Stream/Input/Audio' && p['node.name']?.startsWith('plus-')).length;
    const prompt=()=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/consent.html') && w.isVisible());
    await page(`const originalShare=conference.constructor.prototype.setLocalParticipantProperty;
        conference.constructor.prototype.setLocalParticipantProperty=function(...args){
            if(this!==conference) window.aux=this;
            return originalShare.apply(this,args);
        };void 0`);
    const begin=async(audioOnly=false)=>{
        pcm=[];codes.length=0;
        await tap('shareButton');
        if(audioOnly) await page("$('picture').value='';$('picture').dispatchEvent(new Event('change'))");
        await tap('shareStart');
    };
    const published=async audio=>wait(()=>page(`media.active && $('progress').textContent.includes('正在采集')
        && aux.getLocalTracks().some(t=>t.getType()==='video')
        && aux.getLocalTracks().some(t=>t.getType()==='audio')===${audio}`),'published');
    const stop=async()=>{
        await tap('stopShare');
        await wait(async()=>!taps() && await page('!media.active && !aux.getLocalTracks().length'),'stop');
    };
    const offer=async mix=>{
        await wait(()=>prompt()?.webContents.executeJavaScript("document.body.classList.contains('mix')==="+mix),'consent');
        assert.equal(pcm.length,0);
        assert.equal(taps(),0);
        console.log('PW_ZERO',mix?'output':'warning',pcm.length,taps());
        const frame=prompt().webContents;
        assert.equal(await frame.executeJavaScript("getComputedStyle(document.querySelector('p')).userSelect"),'none');
        assert.ok(await frame.executeJavaScript("document.activeElement.id==='cancel' && !window.client"));
        if (mix) {
            assert.ok(await frame.executeJavaScript("document.querySelectorAll('input').length===2 && !document.body.innerText.includes('MicMarker') && document.getElementById('confirm').disabled"));
        }
        return frame;
    };
    const next=async()=>click('confirm',await offer(false));
    async function select(name){
        const f=await offer(true);
        await f.executeJavaScript("Array.from(document.querySelectorAll('label')).find(n=>n.innerText.includes('"+name+"')).id='pick';void 0");
        await click('pick',f);
        assert.equal(taps(),0);
        await shot('choose-'+name,f);
        return f;
    }
    async function measure(mode){
        await published(true);
        await wait(()=>pcm.length===60,'pcm');
        assert.ok(codes.includes(mode));
        const levels=[500,900,1370].map(freq=>{
            let x=0,y=0,index=0;
            for(const block of pcm.slice(10)) for(let i=0;i<960;i++){
                const angle=2*Math.PI*freq*index++/48000;
                x+=block[i*2]*Math.cos(angle);
                y+=block[i*2]*Math.sin(angle);
            }
            return Math.round(Math.hypot(x,y)/24000);
        });
        console.log('PW_LEVEL',mode,levels.join(','));
        return levels;
    }
    try {
        assert.ok(graph().some(p=>p['media.class']==='Audio/Source/Virtual'));
        await begin();
        await published(false);
        assert.ok(codes.includes('NO_SOURCE') && !prompt() && !taps());
        await stop();
        speaker=player(1370,'DemoA','pulse');
        await delay(650);
        await begin();
        await published(false);
        assert.ok(codes.includes('PW_SELF') && !prompt() && !pcm.length);
        await stop();
        for(const type of ['native','pulse']){
            await change(type);
            await begin();
            if(type==='pulse'){
                await shot('warning',await offer(false));
                await next();
            }
            const [app,other,self]=await measure(type==='native'?'ISOLATED':'PW_APP');
            assert.ok(app>1000 && other<10 && self<10 && taps()===1);
            await stop();
        }
        await change('relay');
        await begin();
        await next();
        await click('cancel',await offer(true));
        await published(false);
        assert.ok(!pcm.length && !taps());
        await shot('video-only',wc);
        await stop();
        await begin(true);
        const cancelOnly=await offer(false);
        await shot('audio-only',cancelOnly);
        await key(cancelOnly,'Escape');
        await wait(()=>page('!media.active'),'audio cancel');
        assert.ok(!pcm.length && !taps());
        await tap('shareClose');
        await begin();
        await next();
        const stale=await select('DemoA');
        await change('replace');
        if (!stale.isDestroyed()) await click('confirm',stale);
        await published(false);
        assert.ok(!pcm.length && !taps());
        console.log('PW_STALE_OK');
        await stop();
        for(const device of ['DemoA','DemoB']){
            await change('relay');
            await begin();
            await next();
            await click('confirm',await select(device));
            const [a,b,self]=await measure('PW_MIX');
            assert.ok(device==='DemoA'?a>1000 && self>1000 && b<10:b>1000 && a<10 && self<10);
            assert.ok(await page("!$('stopMix').hidden"));
            await shot('active',wc);
            if(device==='DemoA') await tap('stopMix');
            else await change('none');
            await published(false);
            await wait(()=>!taps(),'released');
            await stop();
        }
        await change('relay');
        await begin();
        await next();
        await offer(true);
        const log=fs.readFileSync(process.env.HOME+'/profile/diagnostics.json','utf8');
        assert.ok(['PW_APP','PW_MIX','PW_SCAN','excluded=1'].every(code=>log.includes(code)));
        assert.ok(!/DemoA|DemoB|MicMarker|node\.link-group|pw-cat|pacat/.test(log));
        console.log('PW_LOG_OK');
        win.close();
        await wait(()=>wc.isDestroyed() && !prompt() && !taps(),'exit');
        console.log('PW_SDK_OK');
    } finally { speaker?.kill(); }
};
