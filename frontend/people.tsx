import {HostPanel,MemberActions} from './host-panel';
import {displayName} from './room';
import {create} from 'zustand';
import {TrackStats} from './metrics';
import {createPortal} from 'react-dom';
import {useLayoutEffect,useRef,useState} from 'react';
import {dialog,el,type Prefs,useText,useUI} from './state';

interface Channel {
    identity:string;
    value:number;
    shared:boolean;
    set:(value:number)=>void;
}
interface Person {
    box:HTMLElement;
    name:string;
    self:boolean;
    host:boolean;
    mic:boolean;
    camera:boolean;
    sharing:boolean;
    speaking:boolean;
    connection?:string;
    channels:Channel[];
}
type Layout=Prefs['layout'];
const useRoom=create<{list:Person[];layout?:Layout;top?:boolean;focus?:HTMLElement}>(()=>({list:[]}));
export function people(list:Person[]){
    useRoom.setState(s=>({list,focus:list.some(p=>p.box===s.focus)?s.focus:undefined}));
}
function useLayout(){
    const preferred=useUI(s=>s.layout);
    const current=useRoom(s=>s.layout);
    return current??preferred;
}
useUI.subscribe((s,old)=>{if(s.layout!==old.layout)useRoom.setState({layout:undefined,top:false,focus:undefined});});
export const useCount=()=>useRoom(s=>s.list.length);
export function LayoutOptions(){
    const current=useLayout(),top=useRoom(s=>s.top);
    const t=useText();
    const choices=[
        ['grid',t('网格','Grid')],['speaker',t('演讲者，缩略图靠右','Speaker, thumbnails right')],
        ['top',t('演讲者，缩略图在上','Speaker, thumbnails above')],['single',t('单人','Single')]
    ] as const;
    return <div role="menu" onKeyDown={e=>{
        const buttons=Array.from(e.currentTarget.querySelectorAll('button'));
        const i=buttons.indexOf(document.activeElement as HTMLButtonElement);
        if(e.key==="Enter"&&i>=0&&!e.nativeEvent.isComposing){e.preventDefault();buttons[i].click();return;}
        if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
            e.preventDefault();
            buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:
                (i+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length].focus();
        }
    }}>
        {choices.map(([key,label])=><button id={'layout-'+key} role="menuitemradio" key={key}
            aria-checked={key===(current==='speaker'&&top?'top':current)}
            onClick={()=>useRoom.setState({layout:key==='top'?'speaker':key,top:key==='top',focus:undefined})}>{label}</button>)}
    </div>;
}
export function focusPerson(box:HTMLElement){
    const undo=useRoom.getState().focus===box;
    useRoom.setState({layout:undo?'grid':'speaker',focus:undo?undefined:box});
}
export function layoutName(){
    const t=useText();
    return t('切换布局，当前','Change layout, currently ')+{
        grid:t('网格','grid'),speaker:t('演讲者','speaker'),single:t('单人','single')
    }[useLayout()];
}
function Volume({channel}:{channel:Channel}){
    const t=useText();
    const [value,setValue]=useState(channel.value);
    const prior=useRef(1);
    const slider=useRef<HTMLInputElement>(null);
    const label=channel.shared?t('共享声','Shared audio'):t('人声','Voice');
    const mute=value?t('静音','Mute'):t('恢复声音','Unmute');
    const reset=t('复位','Reset');
    const [tip,show]=useState<{left:number;top:number}>();
    const dragging=useRef(false);
    function position(x?:number){
        const input=slider.current!;
        const rect=input.getBoundingClientRect();
        const thumb=rect.left+8+(rect.width-16)*input.valueAsNumber/100;
        show({left:Math.max(rect.left,Math.min(x??thumb,rect.right)),top:rect.top+6});
    }
    function leave(){
        if(!dragging.current)show(undefined);
    }
    const change=(next:number)=>{
        if(next>0)prior.current=next;
        setValue(next);channel.set(next);
    };
    useLayoutEffect(()=>{
        if(!tip)return;
        const hide=()=>show(undefined);
        window.addEventListener('resize',hide);
        document.addEventListener('scroll',hide,true);
        return ()=>{
            window.removeEventListener('resize',hide);
            document.removeEventListener('scroll',hide,true);
        };
    },[!!tip]);
    // Native input also handles non-bubbling range updates.
    useLayoutEffect(()=>{
        const input=slider.current!;
        input.value=String(value*100);
        input.oninput=()=>change(input.valueAsNumber/100);
        return ()=>{input.oninput=null;};
    });
    return <div className="level">
        <span>{label}</span>
        <input ref={slider} type="range" min="0" max="100" aria-label={label} aria-valuetext={Math.round(value*100)+'%'}
            onPointerDown={e=>{dragging.current=true;position(e.clientX);}}
            onPointerMove={e=>position(e.clientX)} onPointerEnter={e=>position(e.clientX)}
            onPointerLeave={leave} onPointerCancel={()=>{dragging.current=false;show(undefined);}}
            onPointerUp={e=>{dragging.current=false;if(e.pointerType!=='mouse'||!e.currentTarget.matches(':hover'))show(undefined);}}
            onKeyUp={()=>position()} onFocus={e=>{if(e.target.matches(':focus-visible'))position();}}
            onBlur={()=>show(undefined)}/>
        {tip&&createPortal(<span className="levelTip" style={tip}>{Math.round(value*100)}%</span>,document.body)}
        <button className="plain" title={mute} aria-label={label+' '+mute} onClick={()=>change(value?0:prior.current)}>
            <img alt="" src={'/assets/jitsi/volume-'+(value?'up':'off')+'.svg'}/>
        </button>
        <button className="plain" title={reset} aria-label={label+' '+reset} onClick={()=>change(1)}>
            <img alt="" src="/assets/jitsi/replay.svg"/>
        </button>
    </div>;
}
function Status({person:p}:{person:Person}){
    const t=useText();
    return <div className="badges">
        {p.self&&<span>{t('本人','You')}</span>}
        {p.host&&<span>{t('主持人','Host')}</span>}
        {p.sharing&&<span>{t('共享中','Sharing')}</span>}
        {p.connection==='interrupted'&&<span>{t('连接中断','Interrupted')}</span>}
        {p.connection==='active'&&<span>{t('已连接','Connected')}</span>}
    </div>;
}
const identities=new WeakMap<HTMLElement,number>();
let serial=0;
function key(box:HTMLElement){
    if(!identities.has(box))identities.set(box,++serial);
    return identities.get(box)!;
}
function open(box:HTMLElement){
    if(!dialog('mixer').open)el('mixButton').click();
    requestAnimationFrame(()=>el('member-'+key(box))?.focus());
}
export function Members(){
    const {list,focus,top}=useRoom();
    const layout=useLayout();
    const t=useText();
    useLayoutEffect(()=>{
        const lead=focus??list.find(p=>p.sharing&&!p.self)?.box??list.find(p=>p.speaking)?.box??list.find(p=>!p.self)?.box??list[0]?.box;
        el('tiles').classList.toggle('above',!!top);
        el('tiles').dataset.layout=list.length<=1?'grid':layout;
        for(const p of list){
            p.box.classList.toggle('lead',p.box===lead);
            p.box.classList.toggle('activeSpeaker',p.speaking);
        }
    },[list,layout,focus,top]);
    return <>
        {list.map(p=>createPortal(<button className="quickVolume" aria-label={p.name+' '+t('音量','Volume')} onClick={()=>open(p.box)}>
            <img alt="" src="/assets/jitsi/sliders.svg"/>
        </button>,p.box.querySelector('.memberTools')!,String(key(p.box))))}
        {createPortal(<><HostPanel/>{list.map(p=><div className="member" key={key(p.box)} tabIndex={-1} id={'member-'+key(p.box)}>
            <div className="memberName"><span>{Array.from(p.name)[0]}</span><b dir="auto" data-speaking={p.speaking}
                    aria-label={p.speaking?p.name+t('，正在发言',', speaking'):undefined}>{p.self?p.name.replace(/（我）$/,''):p.name}</b>
                {!p.self&&<span>#{key(p.box)}</span>}
                <div className="memberDevices">
                    {['video','mic'].map(kind=>{
                        const camera=kind==='video';
                        const title=camera?(p.camera?t('摄像头开','Camera on'):t('摄像头关','Camera off')):
                            (p.mic?t('麦克风开','Mic on'):t('麦克风关','Mic off'));
                        const icon=camera?(p.camera?'video':'video-off'):(p.mic?'mic':'mic-slash');
                        return <img key={kind} alt={title} title={title} src={'/assets/jitsi/'+icon+'.svg'}/>;
                    })}
                </div>
            </div>
            <Status person={p}/>
            {!p.self&&<TrackStats box={p.box}/>}
            {p.channels.map(channel=><Volume key={channel.identity} channel={channel}/>)}
            {!p.self&&<MemberActions box={p.box} label={displayName(p.name)+' #'+key(p.box)}/>}
        </div>)}</>,el('mixRows'))}
    </>;
}
