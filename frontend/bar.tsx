import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {el,useText} from './state';
import {MainRates} from './metrics';
import {useSummary} from './session';
import {PinButton,LayoutOptions,layoutName,useCount} from './people';

type Panel='overview'|'duration'|'network'|'layout';
const clock=(ms:number)=>[3600,60,1].map((unit,i)=>String(Math.floor(ms/1000/unit)%(i?60:Infinity)).padStart(2,'0')).join(':');
function Row({label,children,tag=false}:{label:string;children:ReactNode;tag?:boolean}){
    return <div className="statLine"><span>{label}</span><bdi className={tag?'tag':''}>{children}</bdi></div>;
}
function Details({panel}:{panel:Panel}){
    const {meeting:m,main,guest,total,joined,ordinary,independent,current}=useSummary();
    const count=useCount();
    const t=useText(),unknown=t('未知','Unknown');
    const [other,switchTo]=useState(false);
    const [copied,copy]=useState<boolean>();
    const n=other&&guest?guest:main;
    const title=t('布局','Layout');
    useEffect(()=>{if(!guest)switchTo(false);},[!!guest]);
    if(panel==='layout')return <><h3>{title}</h3><LayoutOptions/></>;
    if(panel==='overview')return <>
        <h3>{t('会议详情','Meeting details')}</h3>
        <Row label={t('会议名称','Meeting')}>{m?.room}</Row>
        <Row label={t('会议链接','Link')}>{m?.link}</Row><hr/>
        <Row label={t('我的昵称','My name')}>{m?.name}</Row>
        <Row label={t('我的身份','My role')} tag>{m?.role===undefined?unknown:m.role?t('主持人','Host'):t('参会者','Participant')}</Row>
        <Row label={t('成员','Members')}>{count||unknown}</Row>
        <Row label={t('连接状态','Status')} tag>{m?.connected?t('已入会','Joined'):t('等待连接','Reconnecting')}</Row>
        <button id="inviteLink" className="route" onClick={async()=>copy(await window.client.invite().catch(()=>false))}>
            {copied===undefined?t('复制邀请链接','Copy invitation link'):copied?t('已复制','Copied'):t('复制失败，重试','Copy failed, retry')}</button>
    </>;
    if(panel==='duration')return <>
        <h3>{t('会议时长','Duration')}</h3>
        <Row label={t('会议开始','Started')}>{m?.start?new Date(m.start).toLocaleString(t('zh-CN','en-GB'),{hour12:false}):unknown}</Row>
        <Row label={t('全会时长','Meeting duration')}>{m?.start?clock(Math.max(0,Date.now()-m.start)):unknown}</Row><hr/>
        <Row label={t('本机参会','Time in meeting')}>{clock(joined)}</Row>
        <Row label={t('本机共享','Time sharing')}>{clock(ordinary+independent)}</Row><hr/>
        <Row label={t('普通共享','Standard sharing')}>{clock(ordinary)}</Row>
        <Row label={t('独立共享合计','Independent sharing')}>{clock(independent)}</Row>
        {guest&&<Row label={t('本次独立共享','Current independent share')}>{clock(current)}</Row>}
    </>;
    function format(v:number|null|undefined,bytes=false){
        if(v==null)return unknown;
        const base=bytes?1024:1000,units=bytes?['B','KiB','MiB','GiB']:['bps','kbps','Mbps','Gbps'];
        let i=0;
        while(v>=base&&i<3){v/=base;i++;}
        return Number(v.toFixed(2))+' '+units[i];
    }
    const status={live:t('已连接','Connected'),offline:t('连接中断','Disconnected'),stale:t('数据过期','Stale'),unknown};
    return <div id="networkStats">
        <h3>{other&&guest?t('独立共享网络','Independent share'):t('主会议网络','Main connection')}</h3>
        <Row label={t('连接状态','Status')} tag>{status[n?.status??'unknown']}</Row>
        <Row label={t('网络环境','Network')}>{n?.type==='wifi'?'Wi-Fi':n?.type??unknown}</Row>
        <Row label={t('传输路径','Transport')}>{n?.path==='JVB'?t('会议桥 JVB','Jitsi Videobridge'):n?.path==='P2P'?t('点对点 P2P','Peer to peer'):unknown}</Row>
        <Row label={t('往返延时','Round trip')}>{n?.rttMs==null?unknown:n.rttMs+' ms'}</Row><hr/>
        <Row label={t('上传速率','Upload')}>{format(n?.upBps)}</Row>
        <Row label={t('下载速率','Download')}>{format(n?.downBps)}</Row>
        {n===main&&<MainRates/>}
        <Row label={t('可用上行（估计）','Estimated uplink')}>{format(n?.availableUpBps)}</Row>
        <Row label={t('可用下行（估计）','Estimated downlink')}>{format(n?.availableDownBps)}</Row><hr/>
        <Row label={t('累计上传','Uploaded')}>{format(n?.sentBytes,true)}</Row>
        <Row label={t('累计下载','Downloaded')}>{format(n?.receivedBytes,true)}</Row>
        {(guest||total.sentBytes!==main?.sentBytes||total.receivedBytes!==main?.receivedBytes)&&<><hr/>
        <Row label={t('本场合计上传','Total uploaded')}>{format(total.sentBytes,true)}</Row>
        <Row label={t('本场合计下载','Total downloaded')}>{format(total.receivedBytes,true)}</Row></>}
        {guest&&<button id="switchNetwork" className="route" onClick={()=>{switchTo(!other);el("barPopup").scrollTop=0;}}>
            {other?t('查看主会议网络','View main connection'):t('查看独立共享网络','View independent share')}</button>}
    </div>;
}

export function MeetingBar(){
    const t=useText(),layout=layoutName();
    const {meeting,joined,main}=useSummary();
    const [panel,set]=useState<Panel>();
    const [full,fullscreen]=useState(false);
    const [awake,wake]=useState(true);
    const header=useRef<HTMLElement>(null);
    const pop=useRef<HTMLDivElement>(null);
    function close(){
        set(undefined);
        if(panel)el(panel).focus();
    }
    useEffect(()=>{window.client.fullscreen(fullscreen);},[]);
    useLayoutEffect(()=>{
        const node=header.current!;
        const update=()=>document.body.style.setProperty('--bar-height',node.offsetHeight+'px');
        const size=new ResizeObserver(update);
        size.observe(node);update();
        return ()=>size.disconnect();
    },[]);
    useEffect(()=>{
        let hide:number;
        function reveal(){
            wake(true);clearTimeout(hide);
            if(full&&!panel)hide=window.setTimeout(()=>{
                if(header.current?.matches(':hover,:has(:focus-visible)'))reveal();
                else wake(false);
            },1800);
        }
        function move(e:PointerEvent){
            if(e.clientY<6)reveal();
        }
        function outside(e:Event){
            const target=e.target as HTMLElement;
            if(panel&&!target.closest('#barPopup,[data-panel]')){
                if(e.type==='pointerdown'&&!target.closest('input,button,select,textarea,a,[contenteditable]'))close();
                else set(undefined);
            }
        }
        function key(e:KeyboardEvent){
            if(e.isComposing||document.querySelector('dialog:modal'))return;
            if(e.key==='F6')reveal();
            if(e.key==='Escape'&&(panel||full)){
                e.preventDefault();e.stopImmediatePropagation();
                if(panel)close();else window.controls.fullscreen();
            }
        }
        const bar=header.current!;
        document.body.classList.toggle('cinema',full);
        reveal();
        bar.addEventListener('pointerenter',reveal);
        bar.addEventListener('pointerleave',reveal);
        window.addEventListener('pointermove',move);
        document.addEventListener('pointerdown',outside,true);
        document.addEventListener('focusin',outside,true);
        document.addEventListener('keydown',key,true);
        return ()=>{
            clearTimeout(hide);
            bar.removeEventListener('pointerenter',reveal);
            bar.removeEventListener('pointerleave',reveal);
            window.removeEventListener('pointermove',move);
            document.removeEventListener('pointerdown',outside,true);
            document.removeEventListener('focusin',outside,true);
            document.removeEventListener('keydown',key,true);
        };
    },[panel,full]);
    useLayoutEffect(()=>{
        if(!panel)return;
        const button=el(panel),box=pop.current!;
        const resize=()=>{
            const rect=button.getBoundingClientRect();
            box.style.top=header.current!.offsetHeight+8+'px';
            box.style.left=Math.max(8,Math.min(rect.left-12,innerWidth-box.offsetWidth-8))+'px';
        };
        const observer=new ResizeObserver(resize);
        observer.observe(header.current!);observer.observe(button);observer.observe(el('meetingSummary'));
        resize();
        (box.querySelector<HTMLButtonElement>('[aria-checked=true]')??el('barClose')).focus();
        return ()=>observer.disconnect();
    },[panel]);
    const compact=t('小窗','Mini');
    const tip=t('小窗，进入成员悬浮窗','Mini mode, float members');
    const labels={overview:t('会议详情','Meeting details'),network:t('网络状态','Network'),duration:t('会议时长','Duration'),layout};
    const button=(id:Panel,child:ReactNode)=><button id={id} title={labels[id]} aria-label={labels[id]}
        data-panel disabled={!meeting} aria-expanded={panel===id} onClick={()=>panel===id?close():set(id)}>{child}</button>;
    const expand=full?t('退出全屏','Exit fullscreen'):t('进入全屏','Fullscreen');
    return <>
        <header id="meetingBar" ref={header} className={full&&!awake&&!panel?'asleep':''}>
            <div className="brand"><span><img src="/assets/jitsi/video.svg" alt=""/></span><b>EverMeet</b></div>
            <div id="meetingSummary">
                {button('overview',<><img src="/assets/jitsi/info-circle.svg" alt=""/><strong id="room" dir="auto"/></>)}
                <span id="phase" className="tag">{t('连接中','Connecting')}</span>
                {button('duration',<time id="clock">{meeting?(meeting.start?clock(Math.max(0,Date.now()-meeting.start)):t('本机 ','You ')+clock(joined)):''}</time>)}
                {button('network',<span className={'signal '+main?.status}/>)}
                {button('layout',<svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true" fill="currentColor"><path d="M1 1h8v8H1zm10 0h8v8h-8zM1 11h8v8H1zm10 0h8v8h-8z"/></svg>)}
                <PinButton/>
                <button id="compactMembers" title={tip} aria-label={tip} disabled={!meeting?.connected}>
                    <img src="/assets/jitsi/pip.svg" alt=""/><span>{compact}</span>
                </button>
                <button className="plain" id="tryHost" hidden title={t('尝试主持人登录','Try host sign-in')}
                    aria-label={t('尝试主持人登录','Try host sign-in')}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M14 3h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5M9 7l5 5-5 5M14 12H3"/>
                    </svg>
                </button>
                <button id="liveStop" onClick={()=>window.controls.stop()} className="danger" hidden>{t('停止共享','Stop sharing')}</button>
            </div>
            <span id="example" className="tag" hidden>{t('离线模拟','Offline demo')}</span>
            <button id="fullButton" title={expand} aria-label={expand} onClick={()=>window.controls.fullscreen()}>
                <img src={'/assets/jitsi/'+(full?'exit':'enter')+'-fullscreen.svg'} alt=""/></button>
        </header>
        {panel&&<div id="barPopup" role="dialog" aria-label={labels[panel]} ref={pop}
            onClick={e=>{if((e.target as HTMLElement).closest('[role=menuitemradio]'))close();}}>
            <button id="barClose" aria-label={t('关闭','Close')} onClick={close}>×</button>
            <Details panel={panel} key={panel}/>
        </div>}
    </>;
}
