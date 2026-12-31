import {useSound,useSoundNames} from './sound';
import {dialog,useText} from './state';

export function Share(){
    const t=useText();
    const sound=useSoundNames()[useSound(s=>s.value.preset)];
    return <>
<dialog id="sharing" aria-labelledby="shareTitle">
    <div className="row"><h2 id="shareTitle">{t('共享屏幕','Share screen')}</h2><button className="icon plain" id="shareClose" onClick={()=>dialog("sharing").close()} aria-label="关闭"><img src="/assets/jitsi/close-large.svg" alt=""/></button></div>
    <p id="shareError" role="alert"></p>
    <form id="shareForm" onSubmit={e=>{e.preventDefault();window.controls.begin();}}>
        <div className="pair">
            <label>{t('画面来源','Picture')}<select id="picture"><option value="yes">整屏</option><option value="">{t('不共享','Off')}</option></select></label>
            <label>{t('声音来源','Sound')}<select id="sound"><option value="yes">{t('系统声音','System audio')}</option><option value="">{t('不共享','Off')}</option></select></label>
        </div>
        <p id="scope"></p>
        <button id="soundLink" onClick={()=>dialog("soundPage").showModal()} type="button" className="plain">{t('共享音质','Audio quality')}<span id="soundLabel">{sound} ›</span></button>
        <fieldset id="videoOptions">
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
        <label className="check"><input type="checkbox" id="independent" defaultChecked/>{t('使用独立共享','Use independent sharing')}</label>
        <p id="extra">{t('会议中会多一位共享成员，方便分开调节人声和共享音量。','Adds a participant to control voice and shared audio separately.')}</p>
        <button id="shareStart" className="primary">{t('开启共享','Start sharing')}</button>
    </form>
    <div id="shareLive" hidden>
        <p id="progress" role="status"></p>
        <p id="screenStats"></p><p id="soundStats"></p>
        <label id="sendSound">共享发送 <output></output><input type="range" min="0" max="200"/></label>
        <button id="stopShare" onClick={()=>window.controls.stop()} className="danger">{t('停止共享','Stop sharing')}</button>
    </div>
</dialog>
<dialog id="mixer" aria-label={t("成员与音量","People and volume")}>
    <div className="row"><h2>{t("成员与音量","People and volume")}</h2><button id="mixClose" onClick={()=>dialog("mixer").close()} className="plain">{t('完成','Done')}</button></div>
    <label id="sendVoice">麦克风发送 <output></output><input type="range" min="0" max="200"/></label>
    <label id="mixShare">共享发送 <output></output><input type="range" min="0" max="200"/></label>
    <div id="mixRows"></div>
</dialog>
    </>;
}
