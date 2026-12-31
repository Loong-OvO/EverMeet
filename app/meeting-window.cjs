const { WebContentsView } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { sameOrigin } = require('./policy.cjs');

const file = path.join(__dirname,'surface.html');
const url = pathToFileURL(file).href;

// The meeting is a native child view. A z-index in index.html cannot paint
// above it. Use bounded local siblings, leaving the rest of the page
// directly interactive. Never install host controls in the conference DOM.
module.exports = function meetingWindow(panel, meeting, origin, sandbox, hotkeys, failed) {
    const remote = meeting.webContents, host = panel.webContents;
    let state, disposed = false, lastMove = 0, css, version = 0, webHidden = false;
    const emit = (type,value) => {
        if (!disposed && !host.isDestroyed()) host.send('chrome',type,value);
    };
    function input(event,key) {
        if (key.type !== 'keyDown' || key.isComposing || key.control || key.meta || key.alt) return;
        if (key.key === 'F11') {
            event.preventDefault();
            if (!key.isAutoRepeat) panel.setFullScreen(!panel.isFullScreen());
        } else if (key.key === 'F6' || (key.key === 'Escape' && state?.popup)) {
            event.preventDefault();
            if (!key.isAutoRepeat) emit(key.key === 'F6' ? 'cycle' : 'dismiss', this === remote ? 'page' : 'control');
        } else if (key.key === 'Escape' && (this !== remote || panel.isFullScreen())) {
            if (!key.isAutoRepeat) emit('escape');
        } else if (this === remote) emit('wake');
    }
    remote.on('before-input-event',input);
    remote.on('before-mouse-event', (_,mouse) => {
        if (mouse.type === 'mouseDown') emit('outside');
        if (mouse.type === 'mouseMove' && state?.full && mouse.y <= 6) emit('edge');
        else if (mouse.type === 'mouseMove' && performance.now()-lastMove > 100) {
            lastMove = performance.now();
            emit('wake');
        }
    });

    remote.on('focus', () => emit('held',false));
    function dismiss() { if (state?.popup) emit('outside'); }
    panel.on('blur',dismiss);
    panel.on('move',dismiss);
    function surface(kind) {
        const view = new WebContentsView({ webPreferences:{
            ...sandbox, preload:path.join(__dirname,'surface-preload.cjs'),
            partition:'meeting-controls-' + remote.id, backgroundThrottling:false
        } });
        const wc = view.webContents;
        wc.session.setPermissionCheckHandler(() => false);
        wc.session.setPermissionRequestHandler((_sender,_permission,done) => done(false));
        wc.on('will-navigate',e => e.preventDefault());
        wc.setWindowOpenHandler(() => ({action:'deny'}));
        wc.on('before-input-event',input);
        hotkeys.listen(wc);
        view.setBackgroundColor('#00000000');
        view.setVisible(false);
        panel.contentView.addChildView(view);
        let loaded = false, size, request, previous, focus;
        function place() {
            if (!request || !size || disposed) return;
            const [width,height] = panel.getContentSize();
            const zoom = host.getZoomFactor();
            const px = n => Math.round(n*zoom);
            const top = px(state.top), bottom = px(state.bottom);
            if (kind === 'title') {
                view.setBounds({x:0,y:0,width,height:top});
            } else if (kind === 'bar') {
                const w = request.docked ? width : Math.min(width,px(size[0]));
                const h = px(size[1]);
                view.setBounds({x:Math.floor((width-w)/2),y:height-h-(request.docked ? 0 : px(16)),width:w,height:h});
            } else {
                const gap = px(8), y = top + gap;
                const w = Math.min(px(356),width-2*gap);
                const x = Math.max(gap,Math.min(width-gap-w,px(request.anchor)-Math.round(w/2)));
                const h = Math.max(1,Math.min(px(size[1]),height-y-gap-Math.max(bottom,px(80))));
                view.setBounds({x,y,width:w,height:h});
            }
            view.setVisible(true);
            if (focus) {
                wc.focus();
                wc.send('focus-control',focus);
                focus = null;
            }
        }
        wc.ipc.on('surface-input',(event,type,value) => {
            if (disposed || event.senderFrame !== wc.mainFrame || event.senderFrame.url !== url) return;
            if (type === 'hidden') {
                if (!request?.items?.length) view.setVisible(false);
            } else if (type === 'size') {
                if (!request || !Array.isArray(value) || value.length !== 2
                    || !value.every(n => Number.isInteger(n) && n > 0 && n < 100000)) return;
                size = value;
                place();
            } else if (kind === 'title' && ['title','overTitle','usingTitle'].includes(type)) {
                if (request) emit(type,value);
            } else if (type === 'action') {
                if (request && (kind === 'bar' || value === request.action)) emit(type,value);
            } else if (['hover','held','outside','dismiss'].includes(type)) emit(type,value);
        });
        function update(model, moveFocus) {
            if (moveFocus) focus = moveFocus;
            if (!loaded || disposed) return;
            if (!model) {
                view.setVisible(false);
                request = previous = focus = null;
                return;
            }
            if (kind === 'popup' && request?.id !== model.id) focus = 'dismiss';
            request = model;
            const zoom = host.getZoomFactor();
            const signature = JSON.stringify([model,zoom,panel.getContentSize()]);
            if (signature !== previous) {
                previous = signature;
                if (wc.getZoomFactor() !== zoom) wc.setZoomFactor(zoom);
                if (kind === 'popup') {
                    const [width,height] = panel.getContentSize();
                    view.setBounds({ ...view.getBounds(), width:Math.min(Math.round(356*zoom),width-Math.round(16*zoom)),
                        height:view.getVisible() ? view.getBounds().height : height });
                }
                wc.send('surface',model);
            } else if (focus) place();
        }
        function broken() { if (!disposed) failed(); }
        wc.on('render-process-gone',broken);
        wc.on('unresponsive',broken);
        wc.on('destroyed',broken);
        wc.loadFile(file).then(() => {
            loaded = true;
            if (state) update(state[kind]);
        }).catch(broken);
        return { update, close() {
            if (!panel.isDestroyed()) panel.contentView.removeChildView(view);
            if (!wc.isDestroyed()) wc.close({waitForBeforeUnload:false});
        } };
    }
    const bar = surface('bar'), popup = surface('popup');
    let title;

    // Keep the upstream actions and shortcuts registered. Only suppress the
    // known in-conference container on the approved main origin, never SSO,
    // the prejoin page or the separate sharing window.
    async function webToolbar(hide) {
        if (hide === webHidden || disposed) return;
        webHidden = hide;
        const epoch = ++version;
        try {
            if (hide) {
                const key = await remote.insertCSS('#new-toolbox.new-toolbox { display:none !important }',{cssOrigin:'user'});
                if (epoch === version) css = key;
                else if (!remote.isDestroyed()) await remote.removeInsertedCSS(key);
            } else if (css) {
                const old = css;
                css = undefined;
                await remote.removeInsertedCSS(old);
            }
        } catch { if (!disposed && epoch === version) emit('fallback'); }
    }
    remote.on('did-start-navigation',event => {
        if (event.isMainFrame && !event.isSameDocument) {
            version++;
            css = undefined;
            webHidden = false;
            emit('outside');
        }
    });
    function layout(next) {
        if (disposed || !next || !Number.isFinite(next.top) || next.top < 24 || next.top > 100
            || ![0,52,64].includes(next.bottom) || !next.bar) return;
        state = next;
        const zoom = host.getZoomFactor();
        const [width,height] = panel.getContentSize();
        // Fullscreen keeps the web viewport constant while the caption comes
        // and goes. At no point is an invisible title view left over the page.
        const top = next.full ? 0 : Math.round(next.top*zoom);
        const side = Math.round(next.side*zoom);
        meeting.setVisible(side < width && !next.covered);
        meeting.setBounds({x:0,y:top,width:Math.max(1,width-side),height:Math.max(1,height-top-Math.round(next.bottom*zoom))});
        webToolbar(next.joined && !next.native && sameOrigin(remote.getURL(),origin));
        if (next.full && !title) title = surface('title');
        const titleFocus = ['info','network','duration'].includes(next.focus);
        title?.update(next.title,titleFocus && next.focus);
        bar.update(next.bar,titleFocus || ['page','host'].includes(next.focus) ? null : next.focus);
        popup.update(next.popup);
        if (next.focus === 'page') remote.focus();
        if (next.focus === 'host') host.focus();
    }
    return { layout, close() {
        disposed = true;
        panel.off('blur',dismiss);
        panel.off('move',dismiss);
        version++;
        bar.close();
        popup.close();
        title?.close();
    } };
};
