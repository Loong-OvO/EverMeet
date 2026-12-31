import {useLayoutEffect,useRef,useState} from 'react';
import {dialog,el,useText} from './state';

interface Entry {
    time:number; stage:string; component:string; level:string; status:string;
    code:string; tip?:string; role?:string; session?:number; stack?:string;
    endReason?:string; version?:string; message?:string; attempt?:number;
}
type Command='view'|'export'|'disable'|'enable'|'clear';
interface Snapshot {enabled:boolean;label:string;rows:Entry[];fault?:boolean;saved?:string|false}
export interface DiagnosticAPI {
    diagnostics(cmd:Command):Promise<Snapshot|null>;
    diagnosticsClosed():void;
    onLogChanged(handler:()=>void):void;
    onBuild(handler:(label:string)=>void):void;
    onDiagnostics(handler:()=>void):void;
}
const clock=new Intl.DateTimeFormat('zh-CN',{
    hour:'2-digit',minute:'2-digit',second:'2-digit',fractionalSecondDigits:3,hour12:false
});
function showBuild(label:string){
    if(!label)return;
    for(const id of ['diagBuild','aboutBuild','buildLabel'])el(id).textContent=label;
    el('buildLabel').hidden=!label.startsWith('DEV-');
}
export function Diagnostics(){
    const t=useText();
    const [data,setData]=useState<Snapshot|null>(null);
    const [query,filter]=useState('');
    const [busy,setBusy]=useState(false);
    const [confirm,ask]=useState(false);
    const [status,message]=useState('');
    const revision=useRef(0);
    const following=useRef(true);
    const pending=useRef(false);
    const [live,setLive]=useState(true);
    function follow(value:boolean){following.current=value;setLive(value);}
    useLayoutEffect(()=>{
        const list=el('diagRows');
        if(following.current)list.scrollTop=list.scrollHeight;
    },[data,query,live,status]);
    useLayoutEffect(()=>{
        const list=el('diagRows');
        const observer=new ResizeObserver(()=>{
            if(following.current)list.scrollTop=list.scrollHeight;
        });
        observer.observe(list);
        return ()=>observer.disconnect();
    },[]);
    const api=window.meeting;
    async function run(cmd:Command){
        const id=++revision.current;
        pending.current=true;ask(false);setBusy(true);message('');
        const state=await api.diagnostics(cmd).catch(()=>null);
        if(id!==revision.current||!dialog('diagnostics').open)return;
        pending.current=false;setData(state);setBusy(false);
        if(!state)return message(t('无法打开诊断','Diagnostics unavailable'));
        showBuild(state.label);
        if(cmd==='clear'||cmd==='enable')follow(true);
        if(state.fault)message(t('无法读写本机记录，请检查存储权限','Check local storage permissions'));
        else if(state.saved===false)message(t('导出失败，请检查下载目录','Cannot export to Downloads'));
        else if(state.saved)message(t('已保存到下载目录 ','Saved to Downloads ')+state.saved);
        else if(cmd==='clear')message(t('记录已清空','Cleared'));
        else if(state.enabled&&!state.rows.length)message(t('暂无记录','No records'));
    }
    useLayoutEffect(()=>{
        api.onBuild(showBuild);
        const show=()=>{dialog('diagnostics').showModal();void run('view');};
        el('debug').onclick=show;
        api.onDiagnostics(show);
        api.onLogChanged(async()=>{
            if(pending.current||!dialog('diagnostics').open)return;
            const id=++revision.current;
            const next=await api.diagnostics('view').catch(()=>null);
            if(next&&id===revision.current&&dialog('diagnostics').open)setData(next);
        });
    },[]);
    const rows=data?.rows.filter(r=>[r.status,r.stage,r.level,r.component,r.code,r.role,r.message,r.stack,r.session,r.attempt].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
    return <dialog id="diagnostics" aria-labelledby="diagTitle" onClose={()=>{
        revision.current++;pending.current=false;follow(true);api.diagnosticsClosed();setData(null);message('');filter('');ask(false);
    }}>
        <div className="row"><h2 id="diagTitle">{t('本地诊断','Local diagnostics')}</h2>
            <button className="icon plain" id="diagClose" data-icon="close-large" aria-label={t('关闭','Close')} autoFocus onClick={()=>dialog('diagnostics').close()}/></div>
        <div className="row"><label htmlFor="diagToggle">{t('调试模式','Debug mode')}</label>
            <input id="diagToggle" type="checkbox" role="switch" disabled={busy||!data} checked={data?.enabled??false} onChange={e=>run(e.target.checked?'enable':'disable')}/></div>
        <p>{t('仅在本机保留最近 300 条。关闭后停止记录并隐藏历史。','Last 300 events on this device. Turning off stops logging and hides history.')}</p>
        <div className="row" id="diagActions">
            <button id="diagRefresh" disabled={busy||!data?.enabled} onClick={()=>run('view')}>{t('刷新','Refresh')}</button>
            <button className="primary" id="diagExport" disabled={busy||!data?.rows.length} onClick={()=>run('export')}>{t('导出','Export')}</button>
            <button id="diagClear" className="plain" disabled={busy||!data} onClick={()=>confirm?run('clear'):ask(true)} onBlur={()=>ask(false)}>{confirm?t('确认清空','Confirm'):t('清空','Clear')}</button>
        </div>
        <input type="search" aria-label={t('筛选记录','Filter events')} placeholder={t('筛选阶段、组件或错误码','Filter stage, component or code')} value={query} onChange={e=>{filter(e.target.value);follow(true);}}/>
        <div className="logMeta"><span id="diagBuild"/>
            {!live&&<button className="plain" id="follow" onClick={()=>follow(true)}>{t('跟随最新','Follow latest')}</button>}
        </div><p id="diagStatus"  role="status">{status}</p>
        <ol id="diagRows" tabIndex={0} onScroll={e=>{
            const node=e.currentTarget;
            follow(node.scrollHeight-node.scrollTop-node.clientHeight<10);
        }} aria-label={t('最近记录','Recent events')}>
            {rows?.map((r,i)=><li key={r.time+'-'+r.stage+'-'+r.code+'-'+i}>
                <div className="logTags">
                    <time dateTime={new Date(r.time).toISOString()} title={new Date(r.time).toLocaleString()}>{clock.format(r.time)}</time>
                    <span className={'log-'+r.level}>{r.level.toUpperCase()}</span>
                    <b>{r.component}</b>
                    {Boolean(r.session)&&<small>{r.role} #{r.session}</small>}
                    {Boolean(r.attempt)&&<small>{t('共享','Share')} #{r.attempt}</small>}
                </div>
                <div>{r.stage} <code>{r.code}</code> {r.code!=='LOG'&&r.status} {r.endReason}</div>
                {r.message&&<pre>{r.message}</pre>}
                {r.stack&&<small>{r.stack}</small>}
                {r.tip&&<small>{r.tip}</small>}
            </li>)}
        </ol>
    </dialog>;
}
