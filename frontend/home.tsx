import {useState} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';
import {useSound,type Sound} from './sound';
import {Settings} from './settings';
import {Diagnostics,type DiagnosticAPI} from './diagnostics';
import {dialog,el,init,type Preference,useText} from './state';

type Mode='guest'|'host'|'classic';
declare global {
    interface Window {
        meeting:DiagnosticAPI & {preference:Preference;soundPreference(next?:Sound):Promise<Sound|null>};
        submitRoom(mode:Mode):void;
        resetJoinError():void;
    }
}
function Home(){
    const [mode,setMode]=useState<Mode>('guest');
    const t=useText();
    const choose=(next:Mode)=>{setMode(next);window.resetJoinError();};
    return <>
    <div className="welcome">
        <form id="join" noValidate onSubmit={e=>{e.preventDefault();window.submitRoom(mode);}}>
            <h1>{t('加入会议','Join meeting')}</h1>
            <div className="entry">
                <label>{t('会议链接','Meeting link')}<input required type="url" placeholder="https://meet.example.org/Room" id="url"
                    autoComplete="off" spellCheck="false" autoFocus aria-describedby="origin"/></label>
                <label>{t('你的昵称','Display name')}<input required maxLength={48} id="name" autoComplete="off" placeholder={t('你的昵称','Display name')}/></label>
                <button id="joinNow" className="primary">{mode==="host"?t("登录入会","Sign in and join"):t("加入会议","Join")}</button>
            </div>
            <div id="entryModes" aria-label={t('入会方式','Join as')} role="group">
                <button type="button" id="joinGuest" aria-pressed={mode==="guest"} onClick={()=>choose("guest")}>{t('访客加入','Join as guest')}</button>
                <button type="button" id="host" aria-pressed={mode==="host"} onClick={()=>choose("host")}>{t('主持人登录','Host sign-in')}</button>
                <button type="button" id="classic" aria-pressed={mode==="classic"} onClick={()=>choose("classic")}>{t('旧版网页','Classic web')}</button>
            </div>
            <p id="origin" role="status">请使用你信任的 HTTPS 会议链接</p>
            <p id="problem" role="alert" hidden></p>
            <label className="check"><input type="checkbox" id="remember"/>{t('在本机记住房间和昵称','Remember this room and name')}</label>
        </form>
        <div id="setup" hidden>
            <div id="monitor">
                <video muted playsInline autoPlay id="preview" hidden></video>
                <div className="avatar" id="initial" data-icon="user"></div>
                <div className="previewTools">
                    <button id="micTest" className="icon" data-icon="mic-slash" aria-pressed="false" aria-label={t('测试麦克风','Test microphone')}></button>
                    <button id="camTest" className="icon" data-icon="video-off" aria-pressed="false" aria-label={t('预览摄像头','Preview camera')}></button>
                </div>
            </div>
            <p id="check" role="status">入会时停止预览，默认关闭麦克风和摄像头。</p>
            <div className="deviceGrid">
                <label>{t('麦克风','Microphone')}<select id="audioinput"></select>
                    <meter min={0} max={1} value={0} aria-label={t('麦克风电平','Microphone level')} id="level"></meter>
                </label>
                <label>{t('摄像头','Camera')}<select id="videoinput"></select></label>
                <label className="speaker">{t('扬声器','Speaker')}<select id="audiooutput"></select></label>
                <button id="listen" data-icon="play">{t('播放测试音','Play test tone')}</button>
            </div>
            <details id="isolation">
                <summary>{t('检查回送样本','Check a feedback sample')}</summary>
                <p id="platform"></p>
                <p>{t('左右声道分别播放 440 和 880 Hz，会议回放使用 1370 Hz。录音仅在本机分析。','Use 440 Hz on the left, 880 Hz on the right and 1370 Hz for meeting playback. Analysis stays local.')}</p>
                <label>{t('选择双声道 WAV','Select stereo WAV')}<input type="file" id="sample" accept=".wav"/></label>
                <p id="result" role="status"></p>
            </details>
        </div>
    </div>
    <section id="history" aria-labelledby="recentTitle">
        <div className="row">
            <h2 id="recentTitle" data-icon="calendar">{t('最近的会议','Recent meetings')}</h2>
            <button id="clear" className="plain" hidden>{t('清除记录','Clear history')}</button>
        </div>
        <div id="recent"></div>
    </section>
    <footer id="about"><span id="buildLabel" hidden></span><button className="plain" id="homeSettings" onClick={()=>dialog('homeDevices').showModal()}>{t('设置','Settings')}</button><button className="plain" id="privacy"  aria-haspopup="dialog">{t('隐私与许可','Privacy & licenses')}</button>
        <button className="plain" id="debug" aria-haspopup="dialog">{t('本地诊断','Diagnostics')}</button>
    </footer>
    <dialog id="trust" aria-labelledby="trustTitle">
        <div className="row"><h2 id="trustTitle">{t('信任此会议站点？','Trust this site?')}</h2>
            <button id="trustClose" className="plain icon" data-icon="close-large" aria-label={t('关闭','Close')}></button></div>
        <p id="trustSite" dir="ltr"></p>
        <p>{t('信任此站点的所有会议。麦克风和摄像头默认关闭，仅在你开启时使用。','Trust all meetings here. Your microphone and camera stay off until you enable them.')}</p>
        <p>{t('共享屏幕需另行确认。在「隐私与许可」可撤销信任。','Screen sharing requires separate permission. Revoke trust under Privacy & licenses.')}</p>
        <div className="row"><button id="deny" autoFocus>{t('拒绝','Deny')}</button><button id="trustNow" className="primary">{t('信任','Trust')}</button></div>
    </dialog>
    <dialog id="connecting" aria-labelledby="connectTitle">
        <h2 id="connectTitle">{t('正在连接会议','Connecting')}</h2><p id="connectSite" dir="ltr"></p>
        <button className="wide" id="cancelConnect">{t('取消','Cancel')}</button>
    </dialog>
    <dialog id="privacyInfo" aria-labelledby="privacyTitle">
        <div className="row">
            <h2 id="privacyTitle">{t('隐私与许可 ','Privacy & licenses ')}<small id="aboutBuild"></small></h2>
            <button className="icon plain" id="dismiss" data-icon="close-large" aria-label={t('关闭','Close')} autoFocus></button>
        </div>
        <h3>{t('已信任的站点','Trusted sites')}</h3>
        <div id="trusted"></div>
        <p id="siteResult" role="status"></p>
        <p>{t('登录服务允许时，本机会记住登录状态。清除仅影响本站在本应用中的登录。','Sign-in may persist if allowed. Clearing affects only this site in EverMeet.')}</p>
        <h3>{t('本机记录','Local history')}</h3>
        <p>{t('本机最多记住六个房间和昵称，可在首页清除。房间名含敏感信息时请勿勾选。','Keep up to six rooms and names locally. Clear them on Home. Avoid saving sensitive room names.')}</p>
        <h3>{t('设备与登录','Devices and sign-in')}</h3>
        <p>{t('设备测试只在本机运行。进入会议时会停止测试，新会议只在你主动开启时使用麦摄。旧版网页仍需逐次授权。','Local device tests stop on entry. Enable the mic and camera yourself. Classic web requires permission each time.')}</p>
        <h3>{t('开源资源','Open source')}</h3>
        <p>{t('EverMeet 是非官方客户端，采用 Apache 2.0 许可。会议核心使用 lib-jitsi-meet，背景和图标来自 Jitsi Meet。第三方许可与署名见安装目录的 resources/licenses。','EverMeet is an unofficial Apache 2.0 client using lib-jitsi-meet and Jitsi Meet artwork. See resources/licenses for credits and terms.')}</p>
    </dialog>
    <Settings onName={value=>{
        const input=el<HTMLInputElement>('name');
        input.value=value;input.dispatchEvent(new Event('input'));
    }}/>
    </>;
}
flushSync(()=>createRoot(el('lobby')).render(<Home/>));
flushSync(()=>createRoot(el('diagnosticsRoot')).render(<Diagnostics/>));
console.debug('Home controls mounted');
void init(window.meeting.preference);
window.meeting.soundPreference().then(value=>{
    if(value)useSound.setState({value,ready:true});
}).catch(()=>{});
