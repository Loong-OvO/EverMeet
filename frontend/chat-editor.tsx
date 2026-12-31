import {useLayoutEffect,useRef,useState} from 'react';
import {draft,saveDraft,sendChat} from './chat';
import {marks,parts,type Mark} from './chat-text';
import {useText} from './state';

function source(node:Node):string{
    if(node.nodeType===Node.TEXT_NODE)return node.textContent??'';
    if(node.nodeName==='BR')return '\n';
    const body=Array.from(node.childNodes,child=>{
        const line=child.nodeName==='DIV'||child.nodeName==='P';
        if(line && child.childNodes.length===1 && child.firstChild?.nodeName==='BR')return '\n';
        return (line && child.previousSibling?'\n':'')+source(child);
    }).join('');
    const mark=marks[node.nodeName.toLowerCase() as Mark];
    return mark && body?mark+body+mark:body;
}
function fill(box:HTMLElement,text:string,raw:boolean){
    box.replaceChildren();
    if(raw){box.textContent=text;return;}
    for(const {tag,text:part} of parts(text)){
        if(tag==='span')box.append(part);
        else {
            const el=document.createElement(tag);
            el.textContent=part;
            box.append(el);
        }
    }
}

export function Composer({peer,enabled,sent}:{peer:string|null;enabled:boolean;sent:()=>void}){
    const t=useText();
    const box=useRef<HTMLDivElement>(null);
    const composing=useRef(false);
    const [raw,setRaw]=useState(false);
    const [text,setText]=useState(()=>draft(peer));
    const [hint,setHint]=useState(false);
    useLayoutEffect(()=>{fill(box.current!,draft(peer),false);},[peer]);
    function changed(){
        const value=source(box.current!);
        setHint(false);
        setText(value);
        saveDraft(peer,value);
    }
    function send(){
        if(!enabled||composing.current||!sendChat(peer,source(box.current!)))return;
        box.current!.replaceChildren();
        changed();
        box.current!.focus();
        sent();
    }
    function insert(text:string){
        if(!enabled||!box.current)return;
        const selection=window.getSelection();
        if(!selection?.rangeCount||!box.current.contains(selection.anchorNode)||!box.current.contains(selection.focusNode))return;
        const range=selection.getRangeAt(0);
        range.deleteContents();
        const node=document.createTextNode(text);
        range.insertNode(node);
        range.setStartAfter(node);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
        changed();
    }
    function format(tag:Mark){
        const selection=window.getSelection();
        if(!selection?.rangeCount||selection.isCollapsed||!box.current?.contains(selection.anchorNode)
            ||!box.current.contains(selection.focusNode)){setHint(true);return;}
        const range=selection.getRangeAt(0);
        const parent=range.startContainer.parentElement;
        if(range.startContainer!==range.endContainer||range.startContainer.nodeType!==Node.TEXT_NODE
            ||selection.toString().includes('\n')||selection.toString().includes(marks[tag][0])){
            setHint(true);return;
        }
        if(parent===box.current){
            const el=document.createElement(tag);
            range.surroundContents(el);
            range.setStartAfter(el);
        }else if(parent && parent.parentElement===box.current){
            const el=parent.localName===tag?document.createTextNode(parent.textContent):document.createElement(tag);
            el.textContent=parent.textContent;
            parent.replaceWith(el);
            range.setStartAfter(el);
        }else return;
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
        changed();
    }
    const invalid=text.length>8192;
    return <div className="composer">
        <div className="chatEdit" ref={box} id="chatEdit" role="textbox" aria-multiline="true"
            aria-label={t('消息','Message')} contentEditable={enabled} spellCheck={false}
            onInput={changed} onCompositionStart={()=>{composing.current=true;}}
            onCompositionEnd={()=>{composing.current=false;changed();}}
            onDrop={e=>e.preventDefault()}
            onPaste={e=>{e.preventDefault();insert(e.clipboardData.getData('text/plain'));}}
            onBeforeInput={e=>{if((e.nativeEvent as InputEvent).inputType?.startsWith('format'))e.preventDefault();}}
            onKeyDown={e=>{
                if(e.nativeEvent.isComposing||composing.current||e.keyCode===229)return;
                if(e.ctrlKey||e.metaKey){
                    if(['b','i','u'].includes(e.key.toLowerCase()))e.preventDefault();
                    return;
                }
                if(e.key!=='Enter'||e.altKey)return;
                e.preventDefault();
                if(e.shiftKey)insert('\n');
                else if(!e.repeat)send();
            }}/>
        {invalid?<small role="alert">{t('消息超过 8192 字符','Message exceeds 8192 characters')}</small>:
            hint&&<small role="status">{t('请选择同一行内的一段文字','Select text within one span')}</small>}
        <div className="chatTools">
            {(['strong','em','code'] as const).map(tag=>{
                const label={strong:t('粗体','Bold'),em:t('斜体','Italic'),code:t('行内代码','Inline code')}[tag];
                const Tag=tag;
                return <button key={tag} id={'chat-'+tag} title={label} aria-label={label} disabled={raw||!enabled}
                    onMouseDown={e=>e.preventDefault()} onClick={()=>format(tag)}><Tag>{{strong:'B',em:'I',code:'<>'}[tag]}</Tag></button>;
            })}
            <button aria-pressed={raw} id="chatRaw" onClick={()=>{
                fill(box.current!,text,!raw);setRaw(!raw);box.current!.focus();
            }}>{raw?t('预览','Preview'):t('原文','Source')}</button>
            <button id="chatSend" className="primary" disabled={!enabled||!text.trim()||invalid} onClick={send}>{t('发送','Send')}</button>
        </div>
    </div>;
}
