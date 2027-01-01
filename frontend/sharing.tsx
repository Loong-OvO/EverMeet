import {useLayoutEffect,useRef} from 'react';
import {create} from 'zustand';
import {useSound,useSoundNames} from './sound';
import {dialog,el,useUI,useText} from './state';

interface Support {linux?:boolean; available:boolean; portal:boolean; reason?:string; scope?:string}
interface Draft {
    support:Support; independent:boolean; picture:boolean; system:boolean;
}
const useDraft=create<Draft>(()=>({
    support:{available:false,portal:false},independent:true,picture:true,system:false
}));
const fields=['width','height','fps','hint'];
declare const sharePresets:Record<string,(string|number)[]|undefined>;
const value=(id:string)=>el<HTMLInputElement|HTMLSelectElement>(id);
function preset(){
    const values=sharePresets[value('preset').value];
    if(!values){el<HTMLDetailsElement>('advanced').open=true;return;}
    fields.forEach((id,i)=>value(id).value=String(values[i]));
}
export function prepareShare({available,portal,reason,scope,linux}:Support){
    // Reset only on a new attempt. Never store a grant, source identifier or room.
    useDraft.setState({support:{available,portal,reason,scope,linux},independent:true,picture:true,system:available});
    value('preset').value=useUI.getState().quality;
    el<HTMLDetailsElement>('advanced').open=false;
    el('shareError').textContent='';
    preset();
}
export function shareOptions(){
    const {independent,picture,system,support}=useDraft.getState();
    return {
        mode:value('preset').value,independent,en:useUI.getState().language==='en',video:picture,systemAudio:independent&&support.available&&system,
        ...Object.fromEntries(fields.map(id=>[id,value(id).value]))
    };
}
const useSend=create(()=>({mic:100,sound:100,lastMic:100,lastSound:100}));
function SendLevel({id}:{id:'sendVoice'|'mixShare'|'sendSound'}){
    const shared=id!=='sendVoice';
    const t=useText();
    const {mic,sound,lastMic,lastSound}=useSend();
    const level=shared?sound:mic;
    const slider=useRef<HTMLInputElement>(null);
    function change(next:number){
        useSend.setState(shared?{sound:next,lastSound:next||lastSound}:{mic:next,lastMic:next||lastMic});
        window.controls.gain(shared,next/100);
    }
    useLayoutEffect(()=>{
        const input=slider.current!;
        input.value=String(level);
        input.oninput=()=>change(input.valueAsNumber);
        return ()=>{input.oninput=null;};
    });
    return <div id={id} className="level">
        <label>{shared?t('共享发送','Share send'):t('麦克风发送','Mic send')} <output>{level}%</output>
            <input ref={slider} type="range" min="0" max="200"/></label>
        <button onClick={()=>change(level?0:shared?lastSound:lastMic)}>{level?t('静音','Mute'):t('恢复','Unmute')}</button>
        <button className="plain" onClick={()=>change(100)}>{t('复位','Reset')}</button>
    </div>;
}

export function Share(){
    const t=useText();
    const sound=useSoundNames()[useSound(s=>s.value.preset)];
    const {independent,picture,system,support}=useDraft();
    const allowed=independent&&support.available;
    const picker=picture&&support.portal;
    useLayoutEffect(()=>{
        const image=value('picture'),sound=value('sound');
        image.value=picture?'yes':'';
        sound.value=system?'yes':'';
        image.onchange=()=>useDraft.setState({picture:!!image.value,system:!image.value||system});
        sound.onchange=()=>useDraft.setState({system:!!sound.value,picture:!sound.value||picture});
        value('preset').onchange=preset;
        fields.forEach((id,i)=>value(id).oninput=()=>{
            const values=sharePresets[value('preset').value];
            if(values&&String(values[i])!==value(id).value)value('preset').value='custom';
        });
        return ()=>{
            image.onchange=sound.onchange=value('preset').onchange=null;
            fields.forEach(id=>value(id).oninput=null);
        };
    },[picture,system]);
    return <>
<dialog id="sharing" aria-labelledby="shareTitle">
    <div className="row"><h2 id="shareTitle">{t('共享屏幕','Share screen')}</h2><button className="icon plain" id="shareClose" onClick={()=>dialog("sharing").close()} aria-label={t('关闭','Close')}><img src="/assets/jitsi/close-large.svg" alt=""/></button></div>
    <p id="shareError" role="alert"></p>
    <form id="shareForm" onSubmit={e=>{e.preventDefault();window.controls.begin();}}>
        <div className="pair">
            <label>{t('画面来源','Picture')}<select id="picture" disabled={!allowed}><option value="yes">{support.portal?t('由系统选择','Choose in system picker'):t('整屏','Entire screen')}</option><option value="">{t('不共享','Off')}</option></select></label>
            <label>{t('声音来源','Sound')}<select id="sound" disabled={!allowed}><option value="yes">{t('系统声音','System audio')}</option><option value="">{t('不共享','Off')}</option></select></label>
        </div>
        <p id="scope">
            {picker&&t('点击“开启共享”，在系统窗口中选择要共享的内容。','Select what to share in the system picker after starting.')}
            {!independent?(picker?'':t('常规共享仅发送画面。','Standard sharing sends video only.')):
                !support.available?support.reason:system?(support.linux
                    ?t('跨窗口共享应用播放，排除 EverMeet。兼容播放和混音需另行确认。','Share playback apps across windows, excluding EverMeet. Compatibility mode and mixed output require separate approval.')
                    :support.scope):''}
        </p>
        <button id="soundLink" hidden={!system} onClick={()=>dialog("soundPage").showModal()} type="button" className="plain">{t('共享音质','Audio quality')}<span id="soundLabel">{sound} ›</span></button>
        <fieldset id="videoOptions" disabled={!picture} hidden={!picture}>
            <label>{t('画质目标','Video target')}<select id="preset"><option value="document">{t('文档','Documents')}</option><option value="balanced">{t('均衡','Balanced')}</option><option value="cinema">{t('影院','Cinema')}</option><option value="game">{t('游戏','Gaming')}</option><option value="custom">{t('自定义','Custom')}</option></select></label>
            <details id="advanced"><summary>{t('高级选项','Advanced')}</summary>
                <div className="pair">
                    <label>{t('最大宽度','Max width')}<input type="number" id="width" min="640" max="3840" required/></label>
                    <label>{t('最大高度','Max height')}<input type="number" id="height" min="360" max="2160" required/></label>
                    <label>{t('帧率上限','Frame rate limit')}<input type="number" id="fps" min="1" max="60" required/></label>
                    <label>{t('偏好','Preference')}<select id="hint"><option value="detail">{t('清晰','Detail')}</option><option value="motion">{t('流畅','Motion')}</option></select></label>
                </div>
                <p>{t('画质随网络调整，以接收端实际画面为准。','Received quality depends on network conditions.')}</p>
            </details>
        </fieldset>
        <label className="check"><input type="checkbox" id="independent" checked={independent}
            onChange={e=>useDraft.setState({independent:e.target.checked,system:e.target.checked&&support.available,picture:true})}/>{t('使用独立共享','Use independent sharing')}</label>
        <p id="extra" hidden={!independent}>{t('会议中会多一位共享成员，方便分开调节人声和共享音量。','Adds a participant to control voice and shared audio separately.')}</p>
        <button id="shareStart" className="primary">{t('开启共享','Start sharing')}</button>
    </form>
    <div id="shareLive" hidden>
        <p id="progress" role="status"></p>
        <p id="screenStats"></p><p id="soundStats"></p>
        <button id="stopMix" hidden>{t('正在共享输出混音，点击停止声音','Sharing mixed output. Stop audio')}</button>
        <SendLevel id="sendSound"/>
        <button id="selfView" hidden>{t('查看我的共享','View my share')}</button>
        <button id="stopShare" onClick={()=>window.controls.stop()} className="danger">{t('停止共享','Stop sharing')}</button>
    </div>
</dialog>
<dialog id="mixer" aria-label={t("成员与音量","People and volume")}>
    <div className="row"><h2>{t("成员与音量","People and volume")}</h2><button id="mixClose" onClick={()=>dialog("mixer").close()} className="plain">{t('完成','Done')}</button></div>
    <SendLevel id="sendVoice"/>
    <SendLevel id="mixShare"/>
    <button className="plain route" id="memberFloat">{t('成员悬浮窗','Float members')}</button>
    <div id="mixRows"></div>
</dialog>
    </>;
}
