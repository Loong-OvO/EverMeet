const kinds = new Map([
    ['joined', ['members','normal','有人入会',2500]],
    ['left', ['departures','normal','有人离会',2500]],
    ['host', ['host','success','主持人已到场',5000]],
    ['offline', ['connection','warning','等待连接',0]],
    ['online', ['connection','success','连接已恢复',2500]],
    ['device', ['media','warning','设备不可用',10000]],
    ['permission', ['media','error','请检查设备权限',0]],
    ['error', ['error','error','会议出现异常',0]]
]);

// Participant IDs, names and SDK errors never cross this boundary.
export function createNotices(render, send) {
    const items = new Map(), timers = new Map(), recent = new Map();
    let closed = false, interrupted = false, moderator = false;
    function dismiss(group) {
        clearTimeout(timers.get(group));
        timers.delete(group);
        if (items.delete(group)) render([...items.values()]);
    }
    function emit(kind,detail) {
        if (closed || !kinds.has(kind)) return;
        if (kind === 'online' && !interrupted) return;
        if (kind === 'offline' && interrupted) return;
        if (kind === 'offline' || kind === 'online') interrupted = kind === 'offline';
        const [group,type,defaultLabel,ttl] = kinds.get(kind);
        const label=kind==='online' && globalThis.document?.documentElement.lang==='en'?'Reconnected':defaultLabel;
        const previous = items.get(group);
        const batch = kind === 'joined' || kind === 'left';
        const now = performance.now();
        if (previous?.kind === kind && !batch && !detail) return;
        if (!previous && group !== 'media' && group !== 'connection' && now - (recent.get(kind) ?? -Infinity) < 2500) return;
        if (batch && previous?.count >= 100) return;
        const count = (previous?.count || 0) + 1;
        const text = batch && count > 1
            ? (count > 99 ? '99+' : count) + (kind === 'joined' ? ' 人入会' : ' 人离会')
            : batch && typeof detail==='string' && detail
                ? detail+(kind==='joined'?' 已入会':' 已离会')
            : group === 'media' && typeof detail === 'string' ? detail : label;
        if (!previous && items.size - Number(items.has('pin')) >= 3) {
            if (batch) return;
            const temporary = [...items.values()].filter(item=>!item.sticky);
            const candidate = temporary.find(item=>item.type === 'normal') || temporary[0];
            if (!candidate) return;
            dismiss(candidate.group);
        }
        if (!batch) clearTimeout(timers.get(group));
        items.set(group,{ group, kind, type, text, count, sticky:!ttl });
        if (ttl && (!batch || !previous)) timers.set(group,setTimeout(()=>dismiss(group),ttl));
        render([...items.values()]);
        if (!previous || previous.kind !== kind) {
            recent.set(kind,now);
            try { send(kind); } catch { /* A closing bridge must not interrupt the meeting. */ }
        }
    }
    // Foreground only. Never send display names through the native notification bridge.
    function pin(name,on,en=document.documentElement.lang==='en') {
        if (closed) return;
        const text=(on?(en?'Pinned ':'已固定 '):(en?'Unpinned ':'已解除固定 '))+name;
        const hint=on?(en?'Use the pin button above to unpin.':'可以通过上方固定按钮点击解除固定'):'';
        clearTimeout(timers.get('pin'));
        items.set('pin',{group:'pin',type:'pin',text,hint,sticky:true});
        timers.set('pin',setTimeout(()=>dismiss('pin'),3200));
        render([...items.values()]);
    }
    function host(present) {
        if (closed || typeof present !== 'boolean' || moderator === present) return;
        moderator = present;
        if (present) emit('host');
        else dismiss('host');
    }
    function dispose() {
        if (closed) return;
        closed = true;
        for (const timer of timers.values()) clearTimeout(timer);
        timers.clear();
        recent.clear();
        items.clear();
        render([]);
    }
    return { emit, pin, host, dismiss, dispose };
}

export function mountNotices(send = ()=>{}) {
    const stack = document.createElement('aside');
    stack.className = 'meeting-notices';
    stack.setAttribute('aria-label','会议通知');
    document.body.append(stack);
    const nodes = new Map(), leaving = new Map();
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    function render(items) {
        for (const [group,node] of nodes) {
            if (items.some(item=>item.group === group)) continue;
            nodes.delete(group);
            if (group==='pin' || reduced.matches || !items.length && closed) node.remove();
            else {
                node.classList.add('leaving');
                node.inert = true;
                leaving.set(node,setTimeout(()=>{
                    leaving.delete(node);
                    node.remove();
                },200));
            }
        }
        for (const {group,type,text,count,hint} of items) {
            let node = nodes.get(group);
            if (!node) {
                node = document.createElement('div');
                const label = document.createElement('span');
                label.setAttribute('role','status');
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'plain';
                const icon = document.createElement('i');
                icon.ariaHidden = 'true';
                button.setAttribute('aria-label','关闭通知');
                button.hidden = group==='connection';
                button.onclick = ()=>notices.dismiss(group);
                node.append(icon,label,button);
                nodes.set(group,node);
                stack.append(node);
            }
            node.className = 'meeting-notice '+type+(count>1 && type==='normal' ? ' group' : '');
            const label=node.children[1];
            if (label.textContent !== text+(hint||'')) {
                label.textContent=text;
                if (hint) {
                    const help=document.createElement('small');
                    help.textContent=hint;
                    label.append(help);
                }
            }
        }
    }
    let closed = false;
    const notices = createNotices(render,send);
    function dispose() {
        closed = true;
        notices.dispose();
        for (const timer of leaving.values()) clearTimeout(timer);
        leaving.clear();
        stack.remove();
        window.removeEventListener('pagehide',dispose);
    }
    window.addEventListener('pagehide',dispose);
    return { ...notices, dispose };
}

// Attach once in enter(), before CONFERENCE_JOINED. Ignore the initial roster.
export function watchConference(room, events, notices, watchConnection=true) {
    let joined = false;
    const hasHost = () => room.isModerator() || room.getParticipants().some(p=>!p.isHidden?.() && p.isModerator());
    const role = () => { if (joined) notices.host(hasHost()); };
    const roster = new Map();
    const visibleName = value => typeof value==='string'
        ? Array.from(value.replace(/[\p{Cc}\p{Cf}]/gu,'').trim()).slice(0,32).join('') : '';
    function guest(id,p) {
        const key = p?.getProperty?.('plusShare');
        if (typeof key!=='string') return false;
        const [v,kind,owner,nonce,extra] = key.split(':');
        if (v!=='1' || kind!=='guest' || !/^[A-Za-z0-9_-]{1,64}$/.test(owner) || extra!==undefined
            || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(nonce)) return false;
        const expected = '1:owner:'+id+':'+nonce;
        return (owner===room.myUserId?.() ? room.getLocalParticipantProperty?.('plusShare')
            : room.getParticipantById?.(owner)?.getProperty?.('plusShare'))===expected;
    }
    function participant(id,p,entering) {
        if (!joined || p?.isHidden?.()) return;
        const previous = roster.get(id);
        if ((entering && previous) || (!entering && id && !previous)) return;
        const name = visibleName(p?.getDisplayName?.());
        if (!entering) {
            clearTimeout(previous?.timeout);
            roster.delete(id);
            if (!previous?.guest && !guest(id,p)) notices.emit('left',name || previous?.name);
        } else {
            const entry = {name};
            roster.set(id,entry);
            const announce = ()=>{
                if (roster.get(id)!==entry || !joined) return;
                entry.guest = guest(id,p);
                if (!entry.guest) notices.emit('joined',visibleName(p?.getDisplayName?.()) || name);
            };
            if (p) entry.timeout = setTimeout(announce,950);
            else announce();
        }
        role();
    }
    const listeners = [
        [events.CONFERENCE_JOINED,()=>{
            for (const p of room.getParticipants()) if (p.getId?.()) roster.set(p.getId(),{name:visibleName(p.getDisplayName?.()),guest:guest(p.getId(),p)});
            joined = true;
            role();
        }],
        [events.USER_JOINED,(id,p)=>participant(id,p,true)],
        [events.USER_LEFT,(id,p)=>participant(id,p,false)],
        [events.USER_ROLE_CHANGED,role],
        [events.CONNECTION_INTERRUPTED,()=>{ if (watchConnection && joined) notices.emit('offline'); }],
        [events.CONNECTION_RESTORED,()=>{ if (watchConnection && joined && !room.isConnectionInterrupted?.()) notices.emit('online'); }],
        [events.KICKED,()=>notices.emit('error')],
        [events.CONFERENCE_FAILED,()=>{ if (joined && !room.isConnectionInterrupted?.()) notices.emit('error'); }]
    ];
    for (const [event,handler] of listeners) room.on(event,handler);
    return ()=>{
        joined = false;
        for (const entry of roster.values()) clearTimeout(entry.timeout);
        roster.clear();
        for (const [event,handler] of listeners) room.off(event,handler);
    };
}
