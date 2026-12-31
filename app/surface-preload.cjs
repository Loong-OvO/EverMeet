// A local, sandboxed child view. No web API is exposed, even to surface.html.
const { ipcRenderer } = require('electron');
const send = (type, value) => ipcRenderer.send('surface-input', type, value);
const $ = id => document.getElementById(id);

window.addEventListener('DOMContentLoaded', () => {
    const bar = $('toolbar'), detail = $('detail'), title = $('titlebar');
    let shown, link, dismissing;
    function button(item) {
        const el = document.createElement('button');
        el.id = item.id;
        const img = document.createElement('img');
        img.alt = '';
        img.className = 'glyph';
        el.append(img);
        el.onclick = () => send('action', item.id);
        return el;
    }
    function toolbar(model) {
        bar.hidden = false;
        for (const name of ['compact','tiny','docked']) bar.classList.toggle(name, Boolean(model[name]));
        const current = document.activeElement;
        for (const el of [...bar.children]) {
            if (!model.items.some(i => i.id === el.id)) el.remove();
        }
        model.items.forEach((item,index) => {
            const el = $(item.id) || button(item);
            if (bar.children[index] !== el) bar.insertBefore(el,bar.children[index] || null);
            el.disabled = item.disabled;
            el.title = item.label;
            el.ariaLabel = item.label;
            el.ariaPressed = item.pressed;
            el.ariaExpanded = item.expanded;
            el.className = item.style;
            if (item.keys) el.setAttribute('aria-keyshortcuts',item.keys);
            else el.removeAttribute('aria-keyshortcuts');
            const path = 'assets/jitsi/' + item.icon + '.svg';
            if (el.firstChild.getAttribute('src') !== path) el.firstChild.src = path;
            if (item.text) {
                if (!el.querySelector('span')) el.append(document.createElement('span'));
                el.lastChild.textContent = item.label;
            } else el.querySelector('span')?.remove();
        });
        if (current !== document.body && !current.isConnected) $('tools')?.focus();
        clearTimeout(dismissing);
        bar.classList.toggle('enter', !shown && !model.docked);
        bar.classList.remove('hide');
        shown = true;
    }
    function popup(model) {
        detail.hidden = false;
        detail.classList.toggle('compact',model.compact);
        detail.classList.toggle('tiny',model.tiny);
        const changed = shown !== model.id;
        detail.classList.toggle('enter',changed);
        shown = model.id;
        $('heading').textContent = model.title;
        const groups = model.groups.map(rows => {
            const dl = document.createElement('dl');
            for (const [key,value,badge] of rows) {
                const dt = document.createElement('dt'), dd = document.createElement('dd');
                dt.textContent = key;
                dd.textContent = value;
                if (badge) dd.className = 'tag';
                dl.append(dt,dd);
            }
            return dl;
        });
        $('fields').replaceChildren(...groups);
        link = model.action;
        $('link').hidden = !link;
        $('link').textContent = model.label || '';
        if (changed) detail.scrollTop = 0;
    }
    $('dismiss').onclick = () => send('dismiss');
    $('link').onclick = () => send('action',link);
    for (const el of title.querySelectorAll('[data-icon]')) {
        const img = document.createElement('img');
        img.src = 'assets/jitsi/' + el.dataset.icon + '.svg';
        img.alt = '';
        img.className = 'glyph';
        el.prepend(img);
    }
    for (const el of title.querySelectorAll('button')) el.onclick = () => send('title',el.id);
    title.onpointerenter = () => send('overTitle',true);
    title.onpointerleave = () => send('overTitle',false);
    title.onkeydown = () => send('usingTitle',true);
    title.onpointerdown = () => send('usingTitle',false);
    title.onfocusout = () => { if (!document.hasFocus()) send('usingTitle',false); };
    ipcRenderer.on('surface', (_, model) => {
        if (model.fullscreen) {
            title.hidden = false;
            for (const id of ['roomName','phase','duration','status']) $(id).textContent = model[id];
            for (const id of ['info','duration','network']) {
                $(id).ariaExpanded = String(model.popup === id);
                $(id).setAttribute('aria-haspopup','dialog');
            }
            $('info').ariaLabel = $('info').title = '会议详情  ' + model.roomName;
            $('phase').classList.toggle('online',model.joined);
            $('network').dataset.state = model.network;
            $('network').ariaLabel = $('network').title = model.label;
            $('duration').ariaLabel = $('duration').title = '会议时长  ' + model.duration;
            send('size',[title.offsetWidth,title.offsetHeight]);
            return;
        }
        if (model.items) {
            if (!model.items.length) {
                shown = false;
                bar.classList.remove('enter');
                bar.classList.add('hide');
                clearTimeout(dismissing);
                dismissing = setTimeout(() => send('hidden'), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 230);
                return;
            }
            toolbar(model);
            send('size',[bar.offsetWidth,bar.offsetHeight]);
        } else {
            popup(model);
            send('size',[detail.offsetWidth,detail.scrollHeight + 2]);
        }
    });
    ipcRenderer.on('focus-control', (_, id) => {
        const control = $(id);
        (control && !control.disabled ? control : bar.querySelector('button:enabled'))?.focus({preventScroll:true});
    });
    bar.onpointerenter = () => send('hover',true);
    bar.onpointerleave = () => {
        const active = document.activeElement;
        if (bar.contains(active) && !active.matches(':focus-visible')) active.blur();
        send('hover',false);
    };
    bar.onpointerdown = () => send('outside');
    bar.onfocusin = () => send('held',true);
    bar.onfocusout = () => send('held',false);
    window.onblur = () => {
        if (!bar.hidden) send('held',false);
        if (!title.hidden) send('usingTitle',false);
    };
    window.onfocus = () => { if (bar.contains(document.activeElement)) send('held',true); };
    window.onkeydown = event => {
        if (event.key === 'Tab' && !detail.hidden) {
            event.preventDefault();
            (document.activeElement === $('dismiss') && link ? $('link') : $('dismiss')).focus();
        }
        if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.repeat) return;
        const action = {m:'mic',v:'camera',p:'people',c:'chat',d:'share','?':'keyHelp'}[event.key.toLowerCase()];
        if (action && !bar.hidden) send('action',action);
    };
});
