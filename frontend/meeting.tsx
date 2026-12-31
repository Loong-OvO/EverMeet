import {bindHost,closeHost,useHost} from './moderation';
import type {Meeting} from './room';
import {chatAccess,connectChat,closeChat,pauseChat,resumeChat} from './chat';
import {ChatButton,ChatPanel} from './chat-panel';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';
import {useState,useEffect} from 'react';
import {useSound,type Sound} from './sound';
import {Settings} from './settings';
import {Share,prepareShare,shareOptions} from './sharing';
import {Members,people,changeLayout,focusPerson,layoutName,Overview} from './people';
import {dialog,el,init,type Preference,useText,useUI} from './state';

type Action='audio'|'video'|'settings'|'exit'|'shareButton'|'mixButton'|'fullscreen';
declare global {
    interface Window {
        client:{preference:Preference;share(action:'quality',value:Sound):Promise<boolean>};
        controls:Record<Action|'stop'|'begin',()=>void> & {rename(value:string):void;refreshLabels():void;
            gain(shared:boolean,value:number):void;
            connection():RTCPeerConnection|undefined;
            source(id:string):{box:HTMLElement;desktop:boolean}|undefined};
        meetingUI:{
            chatAccess:typeof chatAccess;connectRoom(meeting:Meeting):void;closeRoom():void;
            pauseRoom():void;resumeRoom():void;
            ready():void; loadSound(value:Sound):void; sound():Sound; prefs:typeof useUI.getState;
            prepareShare:typeof prepareShare; shareOptions:typeof shareOptions;
            people:typeof people; focus:typeof focusPerson;
        };
    }
}

function Toolbar(){
    const t=useText();
    const language=useUI(s=>s.language);
    useEffect(()=>window.controls?.refreshLabels(),[language]);
    const [fixed,pin]=useState(false);
    const layout=layoutName();
    const waiting=useHost(s=>s.waiting.length);
    const action=(id:Action,icon:string,label:string)=>
        <button key={id} id={id} title={label} aria-label={label} onClick={()=>window.controls[id]()}>
            <img alt="" src={'/assets/jitsi/'+icon+'.svg'}/>
            {id==='mixButton'&&waiting>0&&<b>{waiting>99?'99+':waiting}</b>}
        </button>;
    useEffect(()=>{
        function key(e:KeyboardEvent){
            if(e.isComposing||e.repeat||e.altKey||e.ctrlKey||e.metaKey||!useUI.getState().keys||
                document.querySelector('dialog[open]')||!document.body.classList.contains('joined')||
                document.body.classList.contains('interrupted')||
                (e.target instanceof HTMLElement && (e.target.isContentEditable||e.target.matches('input,textarea,select'))))return;
            const id=({m:'audio',v:'video',p:'mixButton',c:'chatButton',d:'shareButton',w:'layout'} as Record<string,string>)[e.key.toLowerCase()];
            if(e.key==='?')dialog('keyHelp').showModal();
            else if(e.shiftKey&&id==='shareButton'&&!el('liveStop').hidden)window.controls.stop();
            else if(e.shiftKey)return;
            else if(e.key.toLowerCase()==='s')window.controls.fullscreen();
            else if(id)el(id).click();
            else return;
            e.preventDefault();
        }
        window.addEventListener('keydown',key);
        return ()=>window.removeEventListener('keydown',key);
    },[]);
    const pinText=fixed?t('恢复悬浮','Float toolbar'):t('固定到底栏','Dock toolbar');
    return <>
        <nav aria-label={t('会议控制','Meeting controls')}>
            {action('audio','mic-slash',t('开启麦克风','Unmute'))}
            {action('video','video-off',t('开启摄像头','Start camera'))}
            {action('shareButton','screenshare',t('共享屏幕','Share screen'))}
            {action('mixButton','sliders',t('成员与音量','People and volume')+(waiting?t('，等待入会 ', ', waiting ')+waiting:''))}
            <button id="layout" title={layout} aria-label={layout} onClick={changeLayout}>
                <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="currentColor"><path d="M1 1h8v8H1zm10 0h8v8h-8zM1 11h8v8H1zm10 0h8v8h-8z"/></svg>
            </button>
            {action('settings','gear',t('设置','Settings'))}
            <button id="pin" aria-pressed={fixed} title={pinText} aria-label={pinText}
                onClick={()=>pin(document.body.classList.toggle('fixed'))}>
                <img alt="" src={'/assets/jitsi/'+(fixed?'pinned':'pin')+'.svg'}/>
            </button>
            <button id="exit" aria-label={t('离开','Leave')} className="danger" onClick={()=>window.controls.exit()}><img alt="" src="/assets/jitsi/hangup.svg"/>{t('离开','Leave')}</button>
        </nav>
        <dialog id="keyHelp"><h2>{t('快捷键','Shortcuts')}</h2>
            <p>{t('M 麦克风，V 摄像头，P 成员，C 聊天，W 布局，D 共享，Shift+D 停止共享，S 全屏，F6 聚焦会控。','M microphone, V camera, P people, C chat, W layout, D share, Shift+D stop sharing, S full screen, F6 controls.')}</p>
            <button onClick={()=>dialog('keyHelp').close()}>{t('完成','Done')}</button></dialog>
    </>;
}
function Conference(){
    const t=useText();
    return <>
<header><button id="overview" className="plain" onClick={()=>dialog("overviewPanel").showModal()}><strong id="room"/></button><span id="phase" className="tag">{t('连接中','Connecting')}</span><span id="example" className="tag" hidden>离线模拟</span><button className="plain" id="tryHost" hidden>{t('尝试主持人登录','Try host sign-in')}</button><button id="liveStop" onClick={()=>window.controls.stop()} className="danger" hidden>{t('停止共享','Stop sharing')}</button><time id="clock"></time><ChatButton/></header>
<div id="pending" hidden>
    <div className="avatar" aria-hidden="true"><img src="/assets/jitsi/video.svg" alt=""/></div>
    <h2 role="status">{t('等待主持人入会','Waiting for a host')}</h2>
    <p>{t('会议开始后将自动加入','You will join automatically')}</p>
    <button className="primary" id="waitLogin">{t('尝试主持人登录','Try host sign-in')}</button>
    <button className="plain" id="cancelWait">{t('取消等待','Cancel')}</button>
</div>
<p id="loginResult" role="status" hidden></p>
<div id="recovery" hidden>
    <button id="retryCall">{t('重试连接','Retry')}</button>
    <button id="leaveCall" className="danger">{t('离会','Leave')}</button>
</div>
<main id="tiles"></main>
        <Toolbar/>
        <Settings meeting onName={name=>window.controls.rename(name)}/>
        <Share/>

        <Overview/>
        <ChatPanel/>
    </>;
}
let activeMeeting:Meeting|undefined;
window.meetingUI={
    chatAccess,
    connectRoom(meeting){activeMeeting=meeting;connectChat(meeting);bindHost(meeting);},
    pauseRoom(){pauseChat();closeHost();},
    resumeRoom(){resumeChat();if(activeMeeting)bindHost(activeMeeting);},
    closeRoom(){activeMeeting=undefined;closeChat();closeHost();},
    prepareShare,shareOptions,
    loadSound:value=>useSound.setState({value,ready:true}),
    sound:()=>useSound.getState().value,
    ready:()=>{void init(window.client.preference);},prefs:useUI.getState,people,focus:focusPerson};
flushSync(()=>createRoot(el('conferenceRoot')).render(<Conference/>));
flushSync(()=>createRoot(el("membersRoot")).render(<Members/>));
console.debug('Meeting controls mounted');
