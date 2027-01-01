'use strict';

// Only local, short-lived numeric references cross this private port. A
// processor taps a clone of an existing video source, never another receiver.
function memberWindow(refresh,subscriptions) {
    const button=$('memberFloat'),compact=$('compactMembers'),ev=sdk.events.conference;
    const numbers=new WeakMap();
    let serial=0,active,roster=[],available=new Map(),revision=0,last='',timer,queued;
    const levels=new Map(),pipes=new Map();
    function key(object){
        if(!numbers.has(object))numbers.set(object,++serial);
        return numbers.get(object);
    }
    function usable(){return joined&&!closed&&!staged&&!interrupted&&!detached;}
    function label(){
        const en=document.documentElement.lang==='en';
        button.setAttribute('aria-pressed',String(!!active));
        button.textContent=active?(en?'Close member window':'关闭成员悬浮窗'):(en?'Float members':'成员悬浮窗');
        button.disabled=!usable();
    }
    function release(id){
        const pipe=pipes.get(id);
        if(!pipe)return;
        pipes.delete(id);
        pipe.reader.cancel().catch(()=>{});
        pipe.track.stop();
    }
    function clear(){
        for(const id of pipes.keys())release(id);
        subscriptions();
    }
    function stop(request=true){
        if(!active)return;
        const old=active;active=undefined;
        clearInterval(timer);clearTimeout(queued);queued=null;
        levels.clear();available.clear();last='';
        old.port?.close();
        clear();
        if(request)client.members(old.id,false).catch(()=>{});
        label();
    }
    function level(id,value){
        if(!active||!Number.isFinite(value)||value<0.035||value>1)return;
        if(levels.size<64||levels.has(id))levels.set(id,performance.now()+520);
    }
    if(ev.TRACK_AUDIO_LEVEL_CHANGED)conference.on(ev.TRACK_AUDIO_LEVEL_CHANGED,level);
    function update(list){
        roster=list;
        label();
        if(!active?.port||queued)return;
        queued=setTimeout(()=>{queued=null;sync();},40);
    }
    function sync(){
        if(!active?.port||!active.visible||!usable())return;
        const now=performance.now();
        for(const [id,end] of levels)if(end<now)levels.delete(id);
        const next=new Map();
        const people=roster.slice(0,32).map(p=>{
            const video=p.video;
            const source=video?.readyState==='live'?key(video):0;
            if(source)next.set(source,{video,sourceName:p.sourceName});
            const name=p.name.slice(0,64).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').trim();
            return {id:key(p.box),name:name||'参会者',source,
                speaking:p.mic&&levels.has(p.id),dominant:p.speaking};
        });
        let removed=false;
        for(const id of pipes.keys())if(!next.has(id)){release(id);removed=true;}
        available=next;
        if(removed)subscriptions();
        const state={people,audio:local.has('audio'),video:local.has('video'),
            lockAudio:$('audio').disabled,lockVideo:$('video').disabled,en:document.documentElement.lang==='en'};
        for(const person of people){
            if(people.some(other=>other!==person&&other.name===person.name)){
                person.duplicate=true;
            }
        }
        const json=JSON.stringify(state);
        if(json===last)return;
        last=json;
        active.port.postMessage({...state,revision:++revision});
    }
    async function pull(id,pipe){
        if(pipe.pending)return;
        pipe.pending=true;
        let frame;
        try {
            frame=(await pipe.reader.read()).value;
            if(!frame||pipes.get(id)!==pipe)return;
            const scale=Math.min(1,480/frame.displayWidth,270/frame.displayHeight);
            const w=Math.max(1,Math.round(frame.displayWidth*scale)),h=Math.max(1,Math.round(frame.displayHeight*scale));
            if(!pipe.canvas||pipe.canvas.width!==w||pipe.canvas.height!==h)pipe.canvas=new OffscreenCanvas(w,h);
            const ctx=pipe.canvas.getContext('2d',{alpha:false,willReadFrequently:true});
            ctx.drawImage(frame,0,0,w,h);
            const bytes=ctx.getImageData(0,0,w,h).data.buffer;
            active.port.postMessage({id,w,h,bytes},[bytes]);
        } catch { if(pipes.get(id)===pipe)stop(); }
        finally {frame?.close();pipe.pending=false;}
    }
    function receive(view,{data}){
        if(active!==view||!usable())return;
        const now=performance.now();
        if(now-view.at>=1000){view.at=now;view.count=0;}
        if(++view.count>110)return stop();
        if(!view.visible||data?.revision!==revision)return;
        const ids=data.ids;
        if(!Array.isArray(ids)||ids.length>6||new Set(ids).size!==ids.length||ids.some(id=>!available.has(id)))return stop();
        let changed=false;
        for(const id of pipes.keys())if(!ids.includes(id)){release(id);changed=true;}
        for(const id of ids){
            const item=available.get(id);
            if(!pipes.has(id)){
                let track;
                try {
                    track=item.video.clone();
                    const reader=new MediaStreamTrackProcessor({track,maxBufferSize:1}).readable.getReader();
                    pipes.set(id,{reader,track,sourceName:item.sourceName,last:-Infinity});
                    changed=true;
                } catch {track?.stop();stop();return;}
            }
            const pipe=pipes.get(id);
            if(now-pipe.last>=80){pipe.last=now;pull(id,pipe);}
        }
        if(changed)subscriptions();
    }
    function portEvent(event){
        if(event.origin!==location.origin||event.source!==window||event.data?.type!=='member-stream')return;
        const [port]=event.ports;
        if(!port)return;
        const view=active;
        if(!view||view.id!==event.data.id||view.port||!usable())return port.close();
        view.port=port;
        port.onmessage=e=>receive(view,e);
        port.addEventListener('close',()=>{if(active===view)stop();});
        port.onmessageerror=()=>{if(active===view)stop();};
        timer=setInterval(sync,120);
        refresh();sync();
    }
    window.addEventListener('message',portEvent);
    const failure=()=>notices.emit('device',document.documentElement.lang==='en'?'Cannot open member window.':'无法打开成员悬浮窗。');
    client.view((type,data)=>{
        if(type!=='members'||!active||active.id!==data.id)return;
        const cmd=data.action;
        if(cmd==='failed')return failure();
        if(cmd==='closed')return stop(false);
        if(!usable())return stop();
        if(cmd==='hide'||cmd==='show'){
            active.visible=cmd==='show';
            if(!active.visible)clear();
            else {last='';sync();}
            return;
        }
        for(const kind of ['audio','video']){
            if(cmd===kind+(local.has(kind)?'Off':'On')&&!$(kind).disabled)window.controls[kind]();
        }
    });
    async function open(e,mini){
        if(!e.isTrusted||!usable())return;
        if(active){
            if(!mini)return stop();
            const prior=active;
            if(!await client.members(prior.id,'compact').catch(()=>false)&&active===prior)failure();
            return;
        }
        const view=active={id:crypto.randomUUID(),visible:true,at:performance.now(),count:0};
        label();
        if(!await client.members(view.id,mini?'compact':true).catch(()=>false)&&active===view){
            stop(false);failure();
        } else if(active===view&&!mini)$('mixer').close();
    }
    compact.onclick=e=>open(e,true);
    button.onclick=e=>open(e,false);
    return {update,shows:source=>[...pipes.values()].some(p=>p.sourceName===source),stop,
        dispose(){
            // On exit, the host discards the window via leaving/retired.
            // Sending a normal close first would briefly restore the old call.
            stop(!closed);
            roster=[];button.onclick=compact.onclick=null;window.removeEventListener('message',portEvent);
            if(ev.TRACK_AUDIO_LEVEL_CHANGED)conference.off(ev.TRACK_AUDIO_LEVEL_CHANGED,level);}};
}
