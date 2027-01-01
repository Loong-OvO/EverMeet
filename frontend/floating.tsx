import {useEffect,useLayoutEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {create} from 'zustand';

declare function require(name:'electron'):{ipcRenderer:{
    once(event:'member-stream',receive:(event:{ports:MessagePort[]},token:string)=>void):void;
    send(event:'member-control',token:string,command:string):void;
}};
const {ipcRenderer}=require('electron');
interface Person {duplicate?:boolean;id:number;name:string;source:number;speaking:boolean;dominant:boolean}
interface Snapshot {
    people:Person[];audio:boolean;video:boolean;lockAudio:boolean;lockVideo:boolean;en:boolean;revision:number;
}
const useView=create<Snapshot>(()=>({people:[],audio:false,video:false,lockAudio:true,lockVideo:true,en:false,revision:0}));
type Layout='group'|'strip'|'speaker';
type Command='ready'|'audioOn'|'audioOff'|'videoOn'|'videoOff'|'back'|'close'|'grid'|'gridTools'|'strip'|'stripTools';
const id=(n:unknown)=>Number.isSafeInteger(n)&&(n as number)>0;
function valid(s:Snapshot){
    return s&&id(s.revision)&&Array.isArray(s.people)&&s.people.length<=32&&
        [s.audio,s.video,s.lockAudio,s.lockVideo,s.en].every(x=>typeof x==='boolean')&&
        s.people.every(p=>p&&id(p.id)&&(p.duplicate===undefined||p.duplicate===true)&&(p.source===0||id(p.source))&&typeof p.name==='string'&&p.name.length<=64&&
            typeof p.speaking==='boolean'&&typeof p.dominant==='boolean');
}

function mount(port:MessagePort,token:string){
    const command=(action:Command)=>ipcRenderer.send('member-control',token,action);
    const canvases=new Map<number,HTMLCanvasElement>();
    let sources:number[]=[],revision=0;
    function demand(){
        if(revision)port.postMessage({revision,ids:document.hidden?[]:sources});
    }
    function WindowBar(){
        const s=useView();
        const t=(zh:string,en:string)=>s.en?en:zh;
        const [mode,layout]=useState<Layout>('group');
        const [tools,expand]=useState(false);
        const [pin,lock]=useState(0);
        const [feedback,announce]=useState<{text:string;on:boolean}>();
        useEffect(()=>{
            if(!feedback)return;
            const timer=setTimeout(()=>announce(undefined),2600);
            return ()=>clearTimeout(timer);
        },[feedback]);
        const [hidden,hide]=useState<number[]>([]);
        const [capacity,resize]=useState(2);
        const active=s.people.filter(p=>p.speaking).sort((a,b)=>Number(b.dominant)-Number(a.dominant));
        const visible=s.people.filter(p=>!hidden.includes(p.id));
        const pinned=visible.find(p=>p.id===pin);
        const lead=pinned??active.find(p=>p.source&&!hidden.includes(p.id));
        const group=s.people.some(p=>p.source)?visible.filter(p=>p.source||p===pinned):visible;
        const tiles=mode==='strip'?[]:mode==='speaker'?lead?[lead]:[]:
            group.sort((a,b)=>Number(b===pinned)-Number(a===pinned)||Number(b.speaking)-Number(a.speaking)).slice(0,capacity);
        const keys=tiles.filter(p=>p.source).map(p=>p.source);
        const hasVideo=tiles.length>0;
        function toggle(p:Person){
            const on=pin!==p.id;
            lock(on?p.id:0);
            announce({text:(on?t('已固定 ','Pinned '):t('已解除固定 ','Unpinned '))+name(p),on});
        }
        useLayoutEffect(()=>{
            const alive=(n:number)=>s.people.some(p=>p.id===n);
            if(pin&&!alive(pin)){lock(0);announce(undefined);}
            if(hidden.some(n=>!alive(n)))hide(hidden.filter(alive));
            document.documentElement.lang=s.en?'en':'zh-CN';
        },[s]);
        useLayoutEffect(()=>{
            sources=keys;revision=s.revision;demand();
        },[keys.join(','),s.revision]);
        useEffect(()=>{
            // A loaded document alone cannot take over the meeting. Acknowledge
            // the first validated roster only after React mounted the controls.
            if(s.revision>0)command('ready');
        },[s.revision>0]);
        useLayoutEffect(()=>{
            command(hasVideo?tools?'gridTools':'grid':tools?'stripTools':'strip');
        },[hasVideo,tools]);
        useEffect(()=>{
            const measure=()=>{
                const height=innerHeight-42-(tools?40:0);
                resize(Math.min(6,Math.max(1,Math.floor(innerWidth/180))*Math.max(1,Math.floor(height/108))));
            };
            const blur=()=>expand(false);
            const key=(e:KeyboardEvent)=>{
                if(e.key==='Tab')expand(true);
                if(e.key==='Escape')expand(false);
            };
            measure();
            window.addEventListener('resize',measure);
            window.addEventListener('blur',blur);
            window.addEventListener('keydown',key);
            return ()=>{
                window.removeEventListener('resize',measure);
                window.removeEventListener('blur',blur);
                window.removeEventListener('keydown',key);
            };
        },[tools]);
        const button=(name:string,icon:string,label:string,action:Command,on?:boolean,busy=false)=>
            <button id={name} title={label} aria-label={label} disabled={busy} className={on===false?'muted':''}
                onClick={e=>{if(e.isTrusted)command(action);}}>
                <img src={'assets/jitsi/'+icon+'.svg'} alt=""/>{name==='back'&&label}
            </button>;
        const modes={group:t('多人','Group'),strip:t('姓名条','Names'),speaker:t('单视频','Speaker')};
        const name=(p:Person)=>p.duplicate?p.name+' #'+p.id:p.name;
        const names=active.map(name).join(s.en?', ':'、');
        return <div className="shell" onPointerEnter={e=>{if(e.pointerType!=='touch')expand(true);}}
            onPointerLeave={e=>{if(e.pointerType!=='touch')expand(false);}}>
            <nav hidden={!tools}>
                {button('mic',s.audio?'mic':'mic-slash',s.audio?t('静音','Mute'):t('开启麦克风','Unmute'),s.audio?'audioOff':'audioOn',s.audio,s.lockAudio)}
                {button('camera',s.video?'video':'video-off',s.video?t('关闭摄像头','Stop camera'):t('开启摄像头','Start camera'),s.video?'videoOff':'videoOn',s.video,s.lockVideo)}
                {button('back','arrow-back',t('返回主窗','Return'),'back')}
            </nav>
            <header>
                <button id="tools" aria-expanded={tools} aria-label={t('会控','Controls')} onClick={()=>expand(!tools)}>
                    <img src="assets/jitsi/dots-horizontal.svg" alt=""/>
                </button>
                <div id="speakerNames" className={names?'active':''} dir="auto">{!hasVideo&&feedback?feedback.text:names||t('暂无发言','No speaker')}</div>
                {pinned&&<>
                    <button id="unpin" title={t('解除固定 ','Unpin ')+name(pinned)} aria-label={t('解除固定 ','Unpin ')+name(pinned)}
                        onClick={()=>toggle(pinned)}><img src="assets/jitsi/pinned.svg" alt=""/></button>
                    <button id="hideTile" title={t('暂时隐藏固定成员','Temporarily hide pinned member')}
                        onClick={()=>{toggle(pinned);hide(old=>[...old,pinned.id]);}}>{t('隐藏','Hide')}</button>
                </>}
                {hidden.length>0&&<button id="restore" onClick={()=>hide([])}>{t('恢复','Show')}</button>}
                <button id="layout" title={t('切换布局','Change layout')} onClick={()=>layout(mode==='group'?'strip':mode==='strip'?'speaker':'group')}>{modes[mode]}</button>
                {button('close','close-large',t('关闭成员悬浮窗','Close member window'),'close')}
            </header>
            <section data-count={tiles.length}>
                {tiles.map(p=><button className={'tile'+(p.speaking?' talking':'')} key={p.id}
                    aria-pressed={pin===p.id} title={pin===p.id?t('双击解除固定','Double-click to unpin'):t('双击固定','Double-click to pin')}
                    onDoubleClick={()=>toggle(p)} onClick={e=>{if(e.detail===0)toggle(p);}}>
                    {p.source?<canvas key={p.source} ref={node=>{if(node)canvases.set(p.source,node);else canvases.delete(p.source);}}/>:
                        <b>{Array.from(p.name)[0]}</b>}
                    <span dir="auto">{pin===p.id&&<img alt={t('已固定','Pinned')} src="assets/jitsi/pinned.svg"/>}{name(p)}</span>
                </button>)}
            </section>
            {feedback&&hasVideo&&<div className="pinFeedback" role="status"><bdi>{feedback.text}</bdi>
                {feedback.on&&<small>{t('可以通过上方固定按钮点击解除固定','Use the pin button above to unpin.')}</small>}
            </div>}
        </div>;
    }
    createRoot(document.querySelector('main')!).render(<WindowBar/>);
    let count=0,time=performance.now();
    port.onmessage=({data})=>{
        const now=performance.now();
        if(now-time>=1000){count=0;time=now;}
        if(++count>120)return window.close();
        if(data?.bytes instanceof ArrayBuffer){
            const {bytes,id:source,w,h}=data;
            const canvas=canvases.get(source);
            if(!canvas||document.hidden||!sources.includes(source))return;
            if(!id(w)||!id(h)||w>480||h>270||bytes.byteLength!==4*w*h)return window.close();
            if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
            canvas.getContext('2d',{alpha:false})?.putImageData(new ImageData(new Uint8ClampedArray(bytes),w,h),0,0);
            canvas.dataset.ready='true';
        } else if(valid(data)&&data.revision>useView.getState().revision)useView.setState(data,true);
        else window.close();
    };
    port.addEventListener('close',()=>window.close());
    const tick=setInterval(()=>{if(!document.hidden&&sources.length)demand();},110);
    document.addEventListener('visibilitychange',()=>{
        if(document.hidden)for(const c of canvases.values()){c.width=1;delete c.dataset.ready;}
        demand();
    });
    window.addEventListener('pagehide',()=>{clearInterval(tick);port.close();},{once:true});
}
ipcRenderer.once('member-stream',(event,token)=>{
    if(event.ports.length===1&&typeof token==='string'&&token.length===36)mount(event.ports[0],token);
});
