import {useLayoutEffect,useRef} from 'react';
import {ask,available,confirm,useHost} from './moderation';
import {useText} from './state';

function actionNames(t:ReturnType<typeof useText>){
    return {
        mute:t('关闭对方麦克风','Mute microphone'),
        remove:t('移出会议','Remove'),
        grant:t('授予主持人','Grant moderator'),
        enable:t('开启大厅','Enable lobby'),
        disable:t('关闭大厅','Disable lobby'),
        allow:t('批准入会','Admit'),
        deny:t('拒绝入会','Deny')
    };
}
export function MemberActions({box,label}:{box:HTMLElement;label:string}){
    const t=useText();
    const target=useHost(s=>s.members).get(box);
    const busy=useHost(s=>!!s.pending);
    if(!target)return null;
    const names=actionNames(t);
    return <div className="hostActions">
        {(['mute','grant','remove'] as const).map(kind=>available(target,kind)&&
            <button key={kind} data-action={kind} disabled={busy}
                onClick={()=>ask({kind,target,label})}>{names[kind]}</button>)}
    </div>;
}
export function HostPanel(){
    const t=useText();
    const {moderator,lobby,enabled,waiting,confirm:request,pending,status}=useHost();
    const dialog=useRef<HTMLDialogElement>(null);
    const names=actionNames(t);
    useLayoutEffect(()=>{
        const modal=dialog.current;
        if(request && modal && !modal.open)modal.showModal();
        return ()=>modal?.close();
    },[request]);
    if(!moderator)return null;
    const toggle=enabled?'disable':'enable';
    const cancel=()=>useHost.setState({confirm:undefined});
    return <div id="hostPanel">
        {lobby&&<div className="row"><b>{enabled?t('大厅已开启','Lobby on'):t('大厅已关闭','Lobby off')}</b>
            <button id="hostLobby" disabled={!!pending} onClick={()=>ask({kind:toggle,label:t('本次会议','This meeting')})}>{names[toggle]}</button>
        </div>}
        {waiting.map(guest=>{
            const label=(guest.name||t('参会者','Participant'))+' #'+guest.serial;
            return <div className="hostActions" key={guest.serial}>
                <bdi>{label}</bdi>
                {(['allow','deny'] as const).map(kind=><button key={kind} disabled={!!pending}
                    data-action={kind} onClick={()=>ask({kind,guest,label})}>{names[kind]}</button>)}
            </div>;
        })}
        {(pending||status)&&<p role="status">{pending?t('已请求，等待会议服务更新','Request sent, awaiting room update'):status&&{
            failed:t('请求失败或遭到拒绝','Request failed or was denied'),
            timeout:t('未收到确认，请核对当前状态','Unconfirmed. Check the current state.'),
            changed:t('会议状态已变化，请核对','Room state changed. Check the result.'),
            cancelled:t('目标或权限已变化，已取消','Target or permissions changed. Cancelled.')
        }[status]}</p>}
        {request&&<dialog id="hostConfirm" ref={dialog} aria-labelledby="hostQuestion" onCancel={cancel}>
            <h2 id="hostQuestion">{names[request.kind]}？</h2>
            <p dir="auto">{request.label}</p>
            <div className="row"><button id="hostCancel" onClick={cancel}>{t('取消','Cancel')}</button>
                <button id="hostApply" className="danger" onClick={()=>confirm(request)}>{names[request.kind]}</button>
            </div>
        </dialog>}
    </div>;
}
