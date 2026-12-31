import {useLayoutEffect,useRef,useState} from 'react';
import {create} from 'zustand';
import {dialog,useText} from './state';

export interface Sound {
    preset:'auto'|'balanced'|'hifi'|'custom';
    custom:{stereo:boolean;kbps:number};
}
const defaults:Sound={preset:'auto',custom:{stereo:true,kbps:128}};
export const useSound=create<{value:Sound;ready:boolean}>(()=>({value:defaults,ready:false}));
export function useSoundNames(){
    const t=useText();
    return {auto:t('自动','Auto'),balanced:t('均衡','Balanced'),hifi:t('高保真','High fidelity'),custom:t('自定义','Custom')};
}
export function SoundPage({meeting}:{meeting:boolean}){
    const t=useText(),names=useSoundNames();
    const {preset,custom}=useSound(s=>s.value);
    const [failed,setFailed]=useState(false);
    const revision=useRef(0);
    const mode=useRef<HTMLSelectElement>(null);
    const rate=useRef<HTMLInputElement>(null);
    async function save(next:Sound){
        const request=++revision.current;
        useSound.setState({value:next});
        const saved=await (meeting?window.client.share('quality',next):window.meeting.soundPreference(next)).catch(()=>false);
        if(request===revision.current)setFailed(!saved);
    }
    useLayoutEffect(()=>{
        const select=mode.current!;
        select.value=preset;
        select.onchange=()=>save({preset:select.value as Sound['preset'],custom});
        rate.current!.value=String(custom.kbps);
        return ()=>{select.onchange=null;};
    },[preset,custom]);
    function commit(){
        const field=rate.current!;
        if(preset!=='custom')return true;
        if(!field.reportValidity())return false;
        if(custom.kbps!==field.valueAsNumber)void save({preset,custom:{...custom,kbps:field.valueAsNumber}});
        return true;
    }
    return <dialog id="soundPage" aria-labelledby="soundTitle" onClose={()=>{rate.current!.value=String(custom.kbps);}}>
        <div className="row"><h2 id="soundTitle">{t('共享音频','Shared audio')}</h2>
            <button className="plain" id="soundBack" onClick={()=>{if(commit())dialog('soundPage').close();}}>{t('返回','Back')}</button></div>
        <label>{t('共享音质','Audio quality')}<select ref={mode} id="audioPreset">
            {Object.entries(names).map(([v,label])=><option value={v} key={v}>{label}</option>)}
        </select></label>
        <p id="soundDescription">{preset==='custom'?'':preset==='auto'?t('优先立体声，码率自适应','Prefer stereo, adaptive bitrate'):
            preset==='balanced'?t('单声道，上限 48 kbps','Mono, up to 48 kbps'):t('立体声，上限 160 kbps','Stereo, up to 160 kbps')}</p>
        <div id="customAudio" hidden={preset!=='custom'}>
            <label>{t('声道','Channels')}<select id={meeting?'channels':'homeChannels'} value={custom.stereo?'2':'1'}
                onChange={e=>save({preset,custom:{...custom,stereo:e.target.value==='2'}})}>
                <option value="2">{t('立体声','Stereo')}</option><option value="1">{t('单声道','Mono')}</option>
            </select></label>
            <label>{t('码率上限（kbps）','Bitrate limit (kbps)')}<input id={meeting?'audioRate':'homeRate'} ref={rate} type="number" min="24" max="256" required onBlur={commit}/></label>
        </div>
        <p>{t('下次独立共享系统声音时生效，实际音质受协商与网络限制。','Applies to the next independent system audio share. Quality depends on negotiation and the network.')}</p>
        {failed&&<p role="alert">{t('未能保存音质设置','Unable to save audio settings')}</p>}
        <button className="plain" id={meeting?'resetSound':'homeResetSound'} onClick={()=>save(defaults)}>{t('恢复默认','Restore defaults')}</button>
    </dialog>;
}
