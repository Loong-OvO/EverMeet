import {createPortal} from 'react-dom';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import useMediaQuery from '@mui/material/useMediaQuery';
import {clearChat,useChat,readChat,selectChat} from './chat';
import {conversation,type ChatEntry} from './chat-timeline';
import {parts,copyable} from './chat-text';
import {Composer} from './chat-editor';
import {el,useText} from './state';

type Feedback={key:number;message:string;left:number;top:number};
function Entry({item,mine,report}:{item:ChatEntry;mine:boolean;report:(value:Feedback)=>void}){
    const t=useText();
    const name=mine?t('我','Me'):item.name||t('参会者','Participant');
    const time=new Date(item.at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hour12:false});
    if(item.text===undefined)return <p className="chatEvent chatMessageEvent"><bdi>{name}</bdi>
        {item.kind==='join'?t(' 加入了会议',' joined'):t(' 离开了会议',' left')} {time}</p>;
    const text=item.text;
    function copySource(e:React.MouseEvent<HTMLButtonElement>){
        const rect=e.currentTarget.getBoundingClientRect();
        const setCopy=(message:string)=>report({key:item.key,message,left:rect.left+rect.width/2,top:rect.top});
        let written=false;
        if(!copyable(text)){setCopy(t('链接或敏感信息不可复制','Links or sensitive text blocked'));return;}
        const transfer=(event:ClipboardEvent)=>{
            event.preventDefault();
            if(event.clipboardData){
                event.clipboardData.setData('text/plain',text);
                written=true;
            }
        };
        document.addEventListener('copy',transfer,{once:true});
        try{
            setCopy(document.execCommand('copy')&&written?t('已复制','Copied'):t('复制失败','Copy failed'));
        }catch{setCopy(t('复制失败','Copy failed'));}
        finally{document.removeEventListener('copy',transfer);}
    }
    return <article className={mine?'ownMessage':''}>
        <span className="chatAvatar">{Array.from(name)[0]}</span>
        <div>
            <div className="chatBy"><b dir="auto">{name}</b><span>{time}</span>
                <button className="plain" aria-label={t('复制原文','Copy source')} onClick={copySource}>
                    <img src="/assets/jitsi/copy.svg" alt=""/>
                </button>
            </div>
            <div dir="auto" className="chatText">{parts(text).map(({tag:Tag,text},i)=><Tag key={i}>{text}</Tag>)}</div>
            {item.status&&item.status!=='echoed'&&<small className={item.status==='failed'?'chatWarning':''}>
                {{unconfirmed:t('已尝试，未确认','Attempted, unconfirmed'),failed:t('发送失败','Send failed')}[item.status]}
            </small>}
        </div>
    </article>;
}
export function ChatButton(){
    const {open,timeline,enabled,peer}=useChat();
    const t=useText();
    const count=timeline?.entries.filter(e=>e.unread).length||0;
    const label=t('聊天','Chat');
    return <button id="chatButton" className="plain" hidden={!timeline} disabled={!enabled}
        aria-expanded={open} aria-label={label+(count?' '+count:'')} title={label}
        onClick={()=>open?useChat.setState({open:false}):selectChat(peer)}>
        <img alt="" src="/assets/jitsi/message.svg"/>{count>0&&<b>{count>99?'99+':count}</b>}
    </button>;
}
export function ChatPanel(){
    const {timeline,open,peer,contacts,enabled,publicAllowed,privateAllowed,error}=useChat();
    const t=useText();
    const [clearing,setClearing]=useState(false);
    const narrow=useMediaQuery('(max-width:899px)');
    useLayoutEffect(()=>{
        const panel=el<HTMLDialogElement>('mixer');
        const button=el('mixButton');
        if(narrow&&open&&panel.open)panel.close();
        function toggle(){
            button.setAttribute('aria-expanded',String(panel.open));
            if(narrow&&panel.open)useChat.setState({open:false});
        }
        function escape(e:KeyboardEvent){
            if(e.key!=='Escape'||e.isComposing||document.querySelector('dialog:modal,#barPopup'))return;
            if(panel.open){
                panel.close();
                button.focus();
            }else if(open)close();
        }
        panel.addEventListener('toggle',toggle);
        window.addEventListener('keydown',escape);
        return ()=>{
            panel.removeEventListener('toggle',toggle);
            window.removeEventListener('keydown',escape);
        };
    },[open,narrow]);
    const log=useRef<HTMLDivElement>(null);
    const follow=useRef(true);
    const [bottom,setBottom]=useState(true);
    const rows=timeline?conversation(timeline,peer):[];
    const counts=new Map<string|null,number>();
    for(const entry of timeline?.entries??[])if(entry.unread)counts.set(entry.peer,(counts.get(entry.peer)??0)+1);
    const unread=(key:string|null)=>counts.get(key)??0;
    const count=unread(peer);
    const target=contacts.find(c=>c.key===peer);
    const allowed=enabled&&(peer===null?publicAllowed:target?.available&&privateAllowed);
    function close(){
        useChat.setState({open:false});
        el('chatButton').focus();
    }
    function jump(){
        const box=log.current;
        if(!box)return;
        box.scrollTop=box.scrollHeight;
        follow.current=true;
        setBottom(true);
        if(!document.hidden && !document.querySelector('dialog:modal'))readChat(peer);
    }
    useLayoutEffect(()=>{
        setClearing(false);
        if(!open)return;
        jump();
        el('chatPeer')?.focus();
    },[open,peer]);
    useLayoutEffect(()=>{if(open&&follow.current)jump();},[timeline,open]);
    useEffect(()=>{
        const visible=()=>{if(open&&follow.current)jump();};
        document.addEventListener('visibilitychange',visible);
        document.addEventListener('close',visible,true);
        return ()=>{
            document.removeEventListener('visibilitychange',visible);
            document.removeEventListener('close',visible,true);
        };
    },[open,peer]);
    const [feedback,report]=useState<Feedback>();
    useLayoutEffect(()=>report(undefined),[open,peer]);
    useLayoutEffect(()=>{
        if(!feedback)return;
        const hide=()=>report(undefined);
        const timer=setTimeout(hide,1400);
        window.addEventListener('resize',hide);
        document.addEventListener('scroll',hide,true);
        return ()=>{
            clearTimeout(timer);
            window.removeEventListener('resize',hide);
            document.removeEventListener('scroll',hide,true);
        };
    },[feedback]);
    if(!timeline||!open)return null;
    const badge=(key:string|null)=>unread(key)?' ('+unread(key)+')':'';
    function guard(e:React.ClipboardEvent){
        const selected=window.getSelection()?.toString()||'';
        if(!copyable(selected))e.preventDefault();
        else if(selected && e.type==='copy'){
            e.preventDefault();
            e.clipboardData.setData('text/plain',selected);
        }
    }
    return <aside id="chatPanel" inert={!enabled} aria-label={t('聊天','Chat')} onCopy={guard} onCut={guard}
        onDragStart={e=>e.preventDefault()} onKeyDown={e=>{
            if(e.key==='Escape'&&!e.nativeEvent.isComposing){e.stopPropagation();close();}
        }}>
        {feedback&&rows.some(row=>row.key===feedback.key)&&createPortal(
            <span className="copyTip" role="status" style={{left:feedback.left,top:feedback.top}}>{feedback.message}</span>,document.body)}
        <div className="chatTop">
            <h2>{t('聊天','Chat')}</h2>
            <button className="plain" id="chatClear" onClick={()=>setClearing(!clearing)}>{t('清空记录','Clear history')}</button>
            <button id="chatClose" className="plain" aria-label={t('关闭聊天','Close chat')} onClick={close}>×</button>
        </div>
        {clearing&&<div className="chatTools"><small>{t('清空本机全部聊天记录？','Clear all local chat history?')}</small>
            <button onClick={()=>setClearing(false)}>{t('取消','Cancel')}</button>
            <button className="danger" id="clearAll" onClick={()=>{clearChat();setClearing(false);}}>{t('清空','Clear')}</button>
        </div>}
        <select id="chatPeer" aria-label={t('收件人','Recipient')} value={peer??''}
            onChange={e=>selectChat(e.target.value||null)}>
            <option value="">{t('所有人','Everyone')+badge(null)}</option>
            {contacts.map(c=><option value={c.key} key={c.key}>
                {t('私聊','Private')+' '+c.key+' '+(c.name||t('参会者','Participant'))+badge(c.key)}
            </option>)}
        </select>
        {peer!==null&&<small className="privateLabel">{t('私聊，仅发给','Private, to')} {peer} <bdi>{target?.name}</bdi></small>}
        <div className="chatLog" ref={log} tabIndex={0} role="log" aria-label={t('消息记录','Messages')}
            onKeyDown={e=>{
                // Chromium's page-wide Select All skips text inside a nonselectable body.
                if(e.target!==e.currentTarget||e.nativeEvent.isComposing||e.altKey||e.shiftKey
                    ||!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=='a')return;
                e.preventDefault();
                const messages=e.currentTarget.querySelectorAll('.chatText,.chatMessageEvent');
                if(!messages.length)return;
                const last=messages[messages.length-1];
                window.getSelection()?.setBaseAndExtent(messages[0],0,last,last.childNodes.length);
            }}
            onScroll={e=>{
                const box=e.currentTarget;
                follow.current=box.scrollHeight-box.scrollTop-box.clientHeight<12;
                setBottom(follow.current);
                if(follow.current&&!document.hidden&&!document.querySelector('dialog:modal'))readChat(peer);
            }}>
            {!rows.length&&<p className="chatEvent">{t('暂无消息','No messages yet')}</p>}
            {rows.map(item=><Entry report={report} key={item.key} item={item} mine={item.sender===timeline.self}/>)}
        </div>
        {!bottom&&<button id="chatLatest" onClick={jump}>{count?count+t(' 条新消息',' new messages'):t('回到底部','Latest')}</button>}
        {enabled&&(!allowed||error)&&<small role="alert" className="chatWarning">
            {!allowed?t('当前无法发送给此对象','Recipient unavailable'):
                t('消息发送出错，请检查后重试','Message error. Check before retrying.')}
        </small>}
        <Composer key={peer??'public'} peer={peer} enabled={!!allowed} sent={()=>{follow.current=true;jump();}}/>
        {!narrow&&<small className="chatHelp">{t('Enter 发送，Shift+Enter 换行','Enter sends, Shift+Enter adds a line')}</small>}
    </aside>;
}
