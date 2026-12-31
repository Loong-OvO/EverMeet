'use strict';

const summaries = new Map([
    ['joined','有成员加入会议'],
    ['left','有成员离开会议'],
    ['host','主持人已到场'],
    ['offline','会议连接中断'],
    ['online','会议连接已恢复'],
    ['device','请检查会议设备'],
    ['permission','请检查设备权限'],
    ['error','会议出现异常']
]);

// One binding per SDK view. Reuse the host's live session and main-frame check.
function bindNotifications(win, view, trusted, Native = require('electron').Notification) {
    const wc = view.webContents;
    let disposed = false, active, activeKind, last = -Infinity;
    const seen = new Map();
    const valid = () => !disposed && !win.isDestroyed() && !wc.isDestroyed()
        && win.contentView.children.includes(view) && trusted(wc.mainFrame);
    function clear() {
        const old = active;
        active = activeKind = undefined;
        try { old?.close(); } catch { /* The system may already have dismissed it. */ }
    }
    function receive(event, kind) {
        if (!summaries.has(kind) || event.sender !== wc || !valid()
            || event.senderFrame !== wc.mainFrame || !trusted(event.senderFrame)) return;
        if (!win.isMinimized() && win.isFocused()) return;
        const now = performance.now();
        // Recovery can occur inside the global cooldown. Retire the stale
        // alert immediately, even if the replacement is rate-limited.
        const transition = (kind === 'online' && activeKind === 'offline')
            || (kind === 'offline' && activeKind === 'online');
        if (transition) clear();
        if ((!transition && now - last < 5000) || now - (seen.get(kind) ?? -Infinity) < 30000) return;
        last = now;
        seen.set(kind, now);
        try {
            if (!Native.isSupported()) return;
            clear();
            const item = new Native({
                title:'Jitsi Plus', body:summaries.get(kind), silent:true, timeoutType:'default'
            });
            active = item;
            activeKind = kind;
            const forget = () => { if (active === item) active = activeKind = undefined; };
            item.once('close',forget);
            item.once('failed',forget);
            item.once('click',()=>{
                if (active !== item || !valid()) return;
                clear();
                if (win.isMinimized()) win.restore();
                if (valid()) win.focus();
            });
            item.show();
        } catch {
            // The renderer already displays the event, including when the OS denies it.
            clear();
        }
    }
    function dispose() {
        if (disposed) return;
        disposed = true;
        clear();
        seen.clear();
        wc.ipc.off('sdk-notice',receive);
        wc.off('destroyed',dispose);
        win.off('closed',dispose);
        win.off('focus',clear);
    }
    wc.ipc.on('sdk-notice',receive);
    wc.once('destroyed',dispose);
    win.once('closed',dispose);
    win.on('focus',clear);
    return dispose;
}

module.exports = { bindNotifications };
