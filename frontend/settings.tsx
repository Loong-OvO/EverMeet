import {SoundPage,useSound} from './sound';
import {useState,useRef} from 'react';
import useAutocomplete from '@mui/material/useAutocomplete';
import useMediaQuery from '@mui/material/useMediaQuery';
import {useText,useUI,dialog,el,update} from './state';

const categories=[
    ['devices','音频与视频','Audio & video','麦克风 扬声器 摄像头 镜像 降噪 回声 microphone camera speaker mirror noise suppression echo cancellation audio processing 人声 消回声 视频 设备'],
    ['general','常规','General','语言 昵称 显示名 中文 英文 language name english 复位 重置 恢复默认 reset defaults'],
    ['share','共享','Sharing','画质 音质 预设 共享音频 共享声音 立体声 码率 stereo bitrate shared audio quality video sound'],
    ['layout','会议与布局','Meeting layout','网格 演讲者 单人 speaker grid single'],
    ['notifications','通知','Notifications','提醒 系统 notification'],
    ['keys','快捷键','Keyboard shortcuts','热键 按键 hotkey'],
    ['privacy','隐私与站点','Privacy & sites','授权 信任 登录 trust login'],
    ['about','诊断与关于','Diagnostics & about','调试 导出 日志 版本 logs export version']
] as const;
type Category=typeof categories[number];
export function fuzzy(text:string,query:string) {
    let index=0;
    const target=text.toLowerCase();
    for(const c of query.toLowerCase().replace(/\s/g,'')){
        const at=target.indexOf(c,index);
        if(at<0)return false;
        index=at+1;
    }
    return true;
}
export function Settings({meeting=false,onName,version}:{meeting?:boolean;onName:(name:string)=>void;version?:string}){
    const t=useText(), prefs=useUI();
    const narrow=useMediaQuery('(max-width:620px)');
    const [tab,setTab]=useState<Category>(categories[0]);
    const [list,setList]=useState(false);
    const [query,setQuery]=useState('');
    const [changed,setChanged]=useState(false);
    const [reset,setReset]=useState(false);
    const heading=useRef<HTMLHeadingElement>(null);
    const choose=(entry:Category)=>{
        setReset(false);setTab(entry);setQuery('');setList(false);
        requestAnimationFrame(()=>heading.current?.focus());
    };
    const title=(entry:Category)=>t(entry[1],entry[2]);
    const search=useAutocomplete<Category>({
        id:'category',options:categories,getOptionLabel:title,inputValue:query,
        onInputChange:(_,q,why)=>{if(why==='input')setQuery(q);},
        open:!narrow || list,disableCloseOnSelect:true,blurOnSelect:true,
        onChange:(_,v)=>{if(v)choose(v);},
        value:null,filterOptions:(options,{inputValue})=>options.filter(c=>c.some(part=>fuzzy(part,inputValue)))
    });
    const key=tab[0];
    const panel=meeting?'devices':'homeDevices';
    const close=()=>dialog(panel).close();
    const name=useRef<HTMLInputElement>(null);
    const soundReady=useSound(s=>s.ready);
    return <><dialog id={panel} className="preferencesPanel" aria-labelledby="devicesTitle" onClose={()=>{setTab(categories[0]);setReset(false);setChanged(false);setQuery('');setList(false);}}>
        <div className="row"><h2 id="devicesTitle">{t('设置','Settings')}</h2>
            <button className="plain" id={meeting?"dismiss":"settingsDone"} onClick={close}>{t('完成','Done')}</button></div>
        <div className="settingsBody">
            <div ref={search.setAnchorEl} className="categories" hidden={narrow&&!list} {...search.getRootProps()}>
                <input {...search.getInputProps()} type="search" placeholder={t('搜索设置','Search settings')} aria-label={t('搜索设置','Search settings')}/>
                <ul {...search.getListboxProps()}>
                    {(search.groupedOptions as Category[]).map((option,index)=>{
                        const {key:_,...props}=search.getOptionProps({option,index});
                        return <li {...props} key={option[0]} aria-selected={option===tab} tabIndex={0}
                            onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();choose(option);}}}>{title(option)}</li>;
                    })}
                </ul>
                {!search.groupedOptions.length && <p>{t('没有匹配项','No results')}</p>}
            </div>
            <div className="settingsPage" hidden={narrow&&list}>
                {narrow&&<button className="plain route" onClick={()=>{setList(true);requestAnimationFrame(()=>el('category')?.focus());}}>‹ {t('全部设置','All settings')}</button>}
                <h3 ref={heading} tabIndex={-1}>{title(tab)}</h3>
                <div hidden={key!=='devices'}>
                    {meeting?<><label>{t('麦克风','Microphone')}<select id="audioinput"/></label>
                        <label>{t('扬声器','Speaker')}<select id="audiooutput"/></label>
                        <label>{t('摄像头','Camera')}<select id="videoinput"/></label>
                        <p role="alert" id="deviceProblem"/>
                        <button id="refresh">{t('重新检测设备','Refresh devices')}</button></>:
                        <button onClick={()=>{close();el('prepare').click();}}>{t('检查设备','Check devices')}</button>}
                    <p>{t('麦克风请求降噪与回声消除，系统声音单独处理。','Noise suppression and echo cancellation are requested for the microphone only.')}</p>
                    <label className="check"><input type="checkbox" checked={prefs.mirror} onChange={e=>update('mirror',e.target.checked)}/>{t('镜像本地预览','Mirror my preview')}</label>
                </div>
                {key==='general'&&<>
                    <label>{t('语言','Language')}<select id="language" value={prefs.language} onChange={e=>update('language',e.target.value==='en'?'en':'zh')}>
                        <option value="zh">简体中文</option><option value="en">English</option></select></label>
                    <label>{t('本次显示名','Display name for this call')}<input ref={name} maxLength={48} autoComplete="off" onInput={()=>setChanged(false)}/></label>
                    <button onClick={()=>{
                        const text=name.current?.value.trim();
                        if(text&&!/[\\?#\x00-\x1f]/.test(text)){onName(text);setChanged(true);}
                        else name.current?.focus();
                    }}>{changed?t('已应用','Applied'):t('应用','Apply')}</button>
                    {reset?<><p>{t('重置本地镜像、布局与画质目标？','Reset preview mirroring, layout and video quality?')}</p>
                        <div className="row"><button onClick={()=>setReset(false)}>{t('取消','Cancel')}</button>
                            <button id="confirmViewReset" onClick={()=>{void update('resetView');setReset(false);}}>{t('重置','Reset')}</button></div></>:
                        <button id="resetView" className="plain route" onClick={()=>setReset(true)}>{t('重置显示偏好','Reset display preferences')}</button>}
                </>}
                {key==='share'&&<label>{t('下次共享画质','Next share quality')}<select id="defaultQuality" value={prefs.quality} onChange={e=>update('quality',e.target.value as typeof prefs.quality)}>
                    <option value="document">{t('文档','Document')}</option><option value="balanced">{t('均衡','Balanced')}</option>
                    <option value="cinema">{t('影院','Cinema')}</option><option value="game">{t('游戏','Game')}</option>
                </select></label>}
                {<button disabled={!soundReady} onClick={()=>dialog('soundPage').showModal()} hidden={key!=='devices'&&key!=='share'} id="qualityPage">{t('共享音频','Shared audio')} ›</button>}
                {key==='layout'&&<label>{t('默认布局','Default layout')}<select value={prefs.layout} onChange={e=>update('layout',e.target.value as typeof prefs.layout)}>
                    <option value="grid">{t('网格','Grid')}</option><option value="speaker">{t('演讲者','Speaker')}</option><option value="single">{t('单人','Single')}</option></select></label>}
                {key==='notifications'&&<label className="check"><input type="checkbox" checked={prefs.notify} onChange={e=>update('notify',e.target.checked)}/>{t('失焦时发送匿名系统提醒','Send anonymous notifications when unfocused')}</label>}
                {key==='keys'&&<>
                    <label className="check"><input type="checkbox" checked={prefs.keys} onChange={e=>update('keys',e.target.checked)}/>{t('启用会中单键操作','Enable in-call shortcuts')}</label>
                    <p>{t('M 麦克风，V 摄像头，P 成员，C 聊天，S 全屏，W 布局，D 共享面板，Shift+D 停止共享，F6 聚焦会控。','M microphone, V camera, P people, C chat, S full screen, W layout, D share panel, Shift+D stop sharing, F6 controls.')}</p>
                </>}
                {key==='privacy'&&(meeting?<p>{t('站点信任和登录状态可在离会后从首页管理。','Manage site trust and sign-in on the home screen after leaving.')}</p>:
                    <button onClick={()=>el('privacy').click()}>{t('管理站点与登录','Manage sites and sign-in')}</button>)}
                {key==='about'&&<><h3>EverMeet {version}</h3><p>{t('非官方 Jitsi Meet 桌面客户端','Unofficial Jitsi Meet desktop client')}</p><p>Apache 2.0</p></>}
                <button className="plain route" id="openDiagnostics" onClick={meeting?undefined:()=>el('debug').click()}>{t('本地诊断','Local diagnostics')}</button>
                {prefs.fault&&<p role="alert">{t('未能保存本机偏好','Unable to save preferences')}</p>}
            </div>
        </div>
    </dialog><SoundPage meeting={meeting}/></>;
}
