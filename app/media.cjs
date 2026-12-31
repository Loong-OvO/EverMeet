// Serialized into the meeting's main frame. Keep all page dependencies inside the factory.
function createMedia() {
    const levels = new Map(), previous = new Map(), routes = new Map();
    const gains = new WeakMap();
    let lastRoom, connectionKey, lastMix, lastProfile, overlay, pin, timer, duck = false, duckUntil = 0;

    function validGain(value, limit = 2) {
        if (!Number.isFinite(value) || value < 0 || value > limit) throw Error('invalid gain');
    }
    function adjust(node, value) {
        const time = node.context.currentTime;
        node.gain.cancelScheduledValues(time);
        if (value === 0) node.gain.setValueAtTime(0, time);
        else node.gain.setTargetAtTime(value, time, .025);
    }

    // Mirror JitsiLocalTrack's enabled state across effect changes, including mute while setEffect awaits.
    // The original gUM track (and its echo cancellation/noise suppression constraints) stays intact.
    async function gainFor(track, value) {
        const context = new AudioContext();
        const node = context.createGain();
        const output = context.createMediaStreamDestination();
        const result = output.stream.getAudioTracks()[0];
        let source, input;
        node.gain.value = value;
        const effect = {
            isEnabled: candidate => candidate === track,
            startEffect(stream) {
                input = stream.getAudioTracks()[0];
                result.enabled = input.enabled;
                input.enabled = true;
                source = context.createMediaStreamSource(stream);
                source.connect(node).connect(output);
                return output.stream;
            },
            stopEffect() {
                if (input) input.enabled = result.enabled;
                source?.disconnect();
                node.disconnect();
                effect.dispose();
            },
            dispose() {
                result.stop();
                if (context.state !== 'closed') context.close().catch(() => {});
            }
        };
        try {
            await context.resume();
            if (track._streamEffect || track.isMuted() || track.disposed) throw Error('audio track changed');
            await track.setEffect(effect);
            if (track._streamEffect !== effect || track.getTrack() !== result) throw Error('gain not installed');
            return { effect, node };
        } catch (error) {
            effect.dispose();
            throw error;
        }
    }

    // Web NoiseSuppressionEffect already owns the only LJM effect slot. Insert after its
    // initialized filter without restarting RNNoise/Krisp or replacing the published track.
    function noisePath(track) {
        const effect = track?._streamEffect;
        const filter = effect?._noiseSuppressorNode, output = effect?._audioDestination;
        if (filter && output && filter.context === output.context && output.stream?.getAudioTracks()[0] === track.getTrack()) {
            return { filter, output, effect };
        }
    }
    function insertGain({ filter, output, effect }, value) {
        const node = filter.context.createGain();
        node.gain.value = value;
        node.connect(output);
        try {
            filter.disconnect(output);
            try { filter.connect(node); }
            catch (error) { filter.connect(output); throw error; }
        } catch (error) {
            node.disconnect();
            throw error;
        }
        return { node, effect, filter };
    }
    function gainOf(track) {
        const gain = gains.get(track);
        if (gain && gain.effect === track._streamEffect && gain.filter === gain.effect._noiseSuppressorNode
            && gain.node.context.state !== 'closed') return gain;
    }
    async function sendGain(track, value) {
        validGain(value);
        if (!track || track.isMuted() || track.disposed) throw Error('audio unavailable');
        let gain = gainOf(track);
        if (gain) adjust(gain.node, value);
        else {
            if (track._streamEffect) {
                const path = noisePath(track);
                if (!path) throw Error('incompatible or initializing audio effect');
                gain = insertGain(path, value);
            } else {
                if (value === 1) return;
                gain = await gainFor(track, value);
            }
            gains.set(track, gain);
        }
        gain.value = value;
    }
    function desktopAudio() {
        const app = window.APP;
        return app?.store?.getState()?.['features/screen-share']?.desktopAudioTrack
            || app?.conference?._desktopAudioStream;
    }
    function isScreen(t) {
        return t.getVideoType?.() === 'desktop' && !t.isMuted() && t.getTrack?.()?.readyState !== 'ended';
    }
    // Never increase an existing server limit. A single aggregate cap is
    // ambiguous on simulcast, so leave layered senders under Jitsi's control.
    let limited;
    function releaseLimit() {
        const old = limited;
        limited = undefined;
        if (!old) return;
        const restore = async () => {
            const params = old.sender.getParameters();
            if (params.encodings?.length !== 1 || params.encodings[0].maxBitrate !== old.cap) return;
            const entry = params.encodings[0];
            if (old.previous === undefined) delete entry.maxBitrate;
            else entry.maxBitrate = old.previous;
            await old.sender.setParameters(params);
        };
        old.pending.finally(restore).catch(() => {});
    }
    function limitRate(sender, track, kbps) {
        const cap = kbps * 1000;
        if (limited && (limited.sender !== sender || limited.track !== track || limited.cap !== cap)) releaseLimit();
        if (!Number.isInteger(kbps) || kbps < 100 || kbps > 50000 || !sender) return;
        try {
            const params = sender.getParameters();
            if (params.encodings?.length !== 1) return false;
            const entry = params.encodings[0];
            const previous = entry.maxBitrate;
            if (previous <= cap) return true;
            if (limited?.busy) return;
            entry.maxBitrate = cap;
            const request = {sender,track,previous,cap,busy:true};
            request.pending = sender.setParameters(params).catch(() => {}).finally(() => { request.busy = false; });
            limited = request;
            // Verify by reading the negotiated encoding on the next poll.
            return false;
        } catch { return false; }
    }
    function local(room, guest) {
        const audio = room.getLocalAudioTrack?.();
        const mic = !guest && audio && audio !== desktopAudio() ? audio : undefined;
        const screen = room.getLocalTracks().find(isScreen);
        const result = {
            micGain:gainOf(mic)?.value ?? 1,
            micGainAvailable:Boolean(mic?.setEffect && !mic.isMuted()
                && (!mic._streamEffect || gainOf(mic) || noisePath(mic))),
            desktop:Boolean(screen)
        };
        const capture = guest ? window.plusShare?.('state') : undefined;
        const link = room.getActivePeerConnection?.();
        const pc = link?.peerconnection || link;
        const transceivers = pc?.getTransceivers?.();
        const share = desktopAudio();
        const blocked = room.options?.config?.startSilent === true || link?.audioTransferActive === false;
        const sender = track => {
            if (!track || track.isMuted() || track.getTrack()?.readyState !== 'live') return false;
            return transceivers?.some(t => t.sender.track === track.getTrack()
                && ['sendrecv','sendonly'].includes(t.currentDirection)
                && t.sender.getParameters().encodings?.some(e => e.active !== false));
        };
        // A negotiated sender is not proof of reception. Only inbound stats describe the receiver.
        if (guest) {
            result.shareAudioBlocked = blocked;
            result.shareAudioSender = !blocked && sender(share);
            result.guestGain = Number.isFinite(capture?.volume) ? capture.volume : gainOf(share)?.value;
            result.shareGainAvailable = Boolean(!blocked && share && share === audio && !share.isMuted()
                && (Number.isFinite(capture?.volume) || (share.setEffect && (!share._streamEffect || gainOf(share)))));
        }
        const video = screen?.getTrack?.();
        const target = video?.plusTarget;
        result.screenSender = sender(screen);
        const outgoing = video && transceivers?.find(t => t.sender.track === video)?.sender;
        result.bitrateConfigured = limitRate(outgoing,video,target?.kbps);
        if (!guest && !target) return result;
        const fps = video?.getConstraints?.().frameRate;
        const requested = fps?.max ?? fps?.ideal ?? fps;
        if (Number.isInteger(requested) && requested >= 1 && requested <= 60) {
            result.requestedFps = requested;
            try {
                // ScreenObtainer overwrites the capture adapter's detail hint even for an 8 fps document.
                if ('contentHint' in video) video.contentHint = target?.hint || (requested < 15 ? 'detail' : 'motion');
                if (lastProfile !== video && room.setDesktopSharingFrameRate?.(requested)) lastProfile = video;
                result.frameRateConfigured = lastProfile === video;
            } catch { result.frameRateConfigured = false; }
        }
        return result;
    }
    async function shareGain(room, value) {
        validGain(value);
        if (!local(room, true).shareGainAvailable) throw Error('dedicated share audio unavailable');
        // Only one stage owns the gain. Capture adapters with a gain already control the published source.
        if (Number.isFinite(window.plusShare?.('state')?.volume)) {
            await window.plusShare('gain', value);
        } else await sendGain(desktopAudio(), value);
    }

    // Only role defaults leave this meeting. A guest may inherit a share override
    // only while its mutually confirmed owner is the same live participant.
    let preferences = { voice:1, share:1, attenuation:.25 };
    const identities = new WeakMap();
    let sequence = 0;
    function identity(member) {
        if (!identities.has(member)) identities.set(member, ++sequence);
        return identities.get(member);
    }
    function routeFor(id) {
        const shared = lastMix && Object.hasOwn(lastMix.owners,id);
        const owner = shared ? lastMix.owners[id] : id;
        return { owner, kind:shared ? 'share' : 'voice' };
    }
    function level(id) {
        const { owner, kind } = routeFor(id);
        return levels.get(owner)?.[kind] ?? preferences[kind];
    }
    function restore(el) {
        const route = routes.get(el);
        el.removeEventListener?.('volumechange', route.changed);
        if (el.volume === route.value) el.volume = route.base;
        routes.delete(el);
    }
    function write(el, route, value) {
        route.value = Math.min(1, Math.max(0, value));
        if (el.volume !== route.value) el.volume = route.value;
    }
    function routeElement(el, id, target, fade) {
        let route = routes.get(el);
        if (route && route.id !== id) {
            restore(el);
            route = undefined;
        }
        if (!route) {
            route = { id, base:el.volume, value:el.volume };
            route.changed = () => {
                if (el.volume === route.value || !routes.has(el)) return;
                route.base = el.volume;
                write(el, route, route.base * route.target);
            };
            routes.set(el, route);
            el.addEventListener?.('volumechange', route.changed);
        }
        if (el.volume !== route.value) route.base = el.volume;
        route.target = target;
        const next = target * route.base;
        const ramp = fade && Math.abs(next - route.value) > .003;
        write(el, route, ramp ? route.value + (next - route.value) * .24 : next);
        return ramp;
    }

    // Keep Web's existing audio sink, mute policy and output device. Never attach a second player.
    function render(fade = false) {
        if (!lastMix) return;
        const { participants, owners, self } = lastMix;
        const used = new Set();
        const ducking = duck && performance.now() < duckUntil;
        const audio = typeof document === 'undefined' ? [] : Array.from(document.querySelectorAll('audio'));
        let moving = false;
        for (const p of participants) {
            const id = p.getId();
            const shared = Object.hasOwn(owners, id);
            for (const track of p.getTracks().filter(t => t.isAudioTrack())) {
                const raw = track.getTrack?.();
                if (raw?.readyState === 'ended' || (track.getParticipantId && track.getParticipantId() !== id)) continue;
                const elements = [...new Set([...(track.containers || []), ...audio])].filter(el => {
                    if (used.has(el)) return false;
                    if (raw && el.srcObject?.getAudioTracks) {
                        const sources = el.srcObject.getAudioTracks();
                        return sources.length === 1 && sources[0] === raw;
                    }
                    return track.containers?.includes(el) && !('srcObject' in el);
                });
                const primary = elements.find(el => !el.muted && !el.paused && el.isConnected !== false)
                    || elements.find(el => !el.muted && !el.paused) || elements[0];
                for (const el of elements) {
                    used.add(el);
                    const target = el !== primary || id === self ? 0 : level(id) * (shared && ducking ? preferences.attenuation : 1);
                    moving = routeElement(el, id, target, fade && shared && el === primary && id !== self) || moving;
                }
            }
        }
        for (const el of routes.keys()) if (!used.has(el)) restore(el);
        clearTimeout(timer);
        if (moving || ducking) {
            timer = setTimeout(() => render(true), moving ? 32 : Math.max(1, duckUntil - performance.now()));
            timer.unref?.();
        }
    }
    function speaking(id, value) {
        if (!duck || !lastMix || !(value > .035) || id === lastMix.self || Object.hasOwn(lastMix.owners,id)) return;
        const p = lastMix.participants.find(p => p.getId() === id);
        if (!p || !p.getTracks().some(t => t.isAudioTrack() && !t.isMuted())) return;
        const active = duckUntil > performance.now();
        duckUntil = performance.now() + 1100;
        if (!active) render(true);
    }
    function forget(id) {
        levels.delete(id);
        if (overlay?.id === id) closeView();
        if (lastMix) {
            lastMix.participants = lastMix.participants.filter(p => p.getId() !== id);
            lastMix.people.delete(id);
        }
        for (const [el,route] of routes) if (route.id === id) restore(el);
    }
    function onPlay(event) {
        if (event.target.tagName === 'AUDIO') render();
    }
    function reset() {
        if (typeof document !== 'undefined') document.removeEventListener('play', onPlay, true);
        clearTimeout(timer);
        closeView();
        for (const el of routes.keys()) restore(el);
        levels.clear();
        previous.clear();
        releaseLimit();
        ++sampling;
        lastRoom = lastMix = lastProfile = connectionKey = undefined;
        duckUntil = 0;
    }
    function enter(room) {
        if (lastRoom === room) return;
        reset();
        lastRoom = room;
        if (typeof document !== 'undefined') document.addEventListener('play', onPlay, true);
    }
    function tick(room, participants, owners = {}, self) {
        enter(room);
        if (overlay && (!participants.some(p => p.getId() === overlay.id) || !overlay.valid())) closeView();
        const people = new Map(participants.map(p => [p.getId(), p]));
        for (const [id, override] of levels) {
            if (people.get(id) !== override.member || Object.hasOwn(owners,id)) levels.delete(id);
        }
        lastMix = { participants, owners, self, people };
        render(true);
    }

    // Web represents a desktop as a virtual participant keyed by JitsiTrack.getSourceName().
    // Use its own video-quality subscriber for receiver constraints, and respect a later user pin.
    function select(track, id) {
        const store = window.APP?.store;
        const state = store?.getState()?.['features/base/participants'];
        const source = track.getSourceName?.();
        if (!state?.remote?.has) return;
        const target = source && state.remote.has(source) ? source : id;
        if (!state.remote.has(target)) return;
        const before = state.pinnedParticipant;
        store.dispatch({ type:'PIN_PARTICIPANT', participant:{id:target} });
        pin = () => {
            const now = store.getState()['features/base/participants'];
            if (now?.pinnedParticipant === target) {
                store.dispatch({ type:'PIN_PARTICIPANT', participant:{ id:before } });
            }
        };
    }
    function closeView() {
        if (!overlay) return;
        const { layer, screen, dispose } = overlay;
        overlay = undefined;
        if (dispose) dispose();
        else {
            screen.onleavepictureinpicture = null;
            if (document.pictureInPictureElement === screen) document.exitPictureInPicture().catch(() => {});
            screen.pause();
            screen.srcObject = null;
            layer.close();
            layer.remove();
        }
        const restorePin = pin;
        pin = undefined;
        try { restorePin?.(); } catch { /* Redux may have torn down the conference already. */ }
    }
    function detach(room, {id,identity:expected,nonce}) {
        const member = room.getParticipantById(id);
        const desktop = member?.getTracks().find(isScreen);
        const raw = desktop?.getTrack();
        if (!raw || raw.kind !== 'video' || identity(member) !== expected || typeof nonce !== 'string'
            || id === lastMix?.self || !window.MediaStreamTrackProcessor) throw Error('unavailable screen');
        closeView();
        const track = raw.clone();
        let port, reader, timer, reading = false;
        const valid = () => room.getParticipantById(id) === member && member.getTracks().includes(desktop)
            && isScreen(desktop) && desktop.getTrack() === raw && track.readyState === 'live';
        const view = overlay = {id, nonce, valid, dispose() {
            clearTimeout(timer);
            window.removeEventListener('message', connect);
            window.removeEventListener('pagehide', end);
            raw.removeEventListener('ended', end);
            reader?.cancel().catch(() => {});
            track.stop();
            port?.postMessage('ended');
            port?.close();
        }};
        function end() { if (overlay === view) closeView(); }
        function connect(event) {
            if (event.source !== window || event.origin !== location.origin
                || event.data?.type !== 'plus-view' || event.data.id !== nonce || !event.ports.length) return;
            window.removeEventListener('message',connect);
            clearTimeout(timer);
            [port] = event.ports;
            port.addEventListener('close',end);
            port.onmessageerror = end;
            port.onmessage = async ({data}) => {
                if (data !== 'next' || reading || !valid()) return end();
                reading = true;
                let frame;
                try {
                    const {value,done} = await reader.read();
                    frame = value;
                    if (done || overlay !== view || !valid()) return end();
                    const {format,timestamp,displayWidth,displayHeight,visibleRect} = frame;
                    const bytes = new ArrayBuffer(frame.allocationSize());
                    const layout = await frame.copyTo(bytes);
                    if (overlay === view) port.postMessage({bytes,init:{format,timestamp,displayWidth,displayHeight,
                        codedWidth:visibleRect.width,codedHeight:visibleRect.height,layout}},[bytes]);
                } catch { end(); }
                finally { frame?.close(); reading = false; }
            };
        }
        try {
            reader = new MediaStreamTrackProcessor({track,maxBufferSize:1}).readable.getReader();
            window.addEventListener('message',connect);
            window.addEventListener('pagehide',end);
            raw.addEventListener('ended',end);
            timer = setTimeout(end,8000);
            select(desktop,id);
        } catch (err) { end(); throw err; }
    }

    async function watch(room, id, floating) {
        const choose = () => room.getParticipantById(id)?.getTracks().find(isScreen);
        const desktop = choose();
        const track = desktop?.getTrack();
        if (!track || track.readyState !== 'live') throw Error('screen unavailable');
        if (floating && !document.pictureInPictureEnabled) throw Error('picture in picture unavailable');
        closeView();
        const layer = document.createElement('dialog');
        const screen = document.createElement('video');
        const view = overlay = { layer, screen, id, valid:() => track.readyState === 'live' && choose()?.getTrack() === track };
        screen.muted = true;
        screen.srcObject = new MediaStream([track]);
        layer.setAttribute('aria-label', '查看共享屏幕');
        Object.assign(layer.style, { width:'96vw', height:'92vh', maxWidth:'100%', maxHeight:'100%', margin:'auto',
            background:'#141414', color:'#fff', padding:'0', border:'1px solid #3d3d3d', borderRadius:'8px',
            boxShadow:'0 6px 28px #0008', overflow:'hidden' });
        Object.assign(screen.style, { display:'block', width:'100%', height:'100%', objectFit:'contain' });
        // A modal dialog itself is ineligible for requestFullscreen. Promote its contents instead.
        const content = document.createElement('div');
        Object.assign(content.style,{ display:'flex', flexDirection:'column', width:'100%', height:'100%', background:'#141414' });
        const tools = document.createElement('div');
        Object.assign(tools.style,{ display:'flex', flexWrap:'wrap', alignItems:'center', gap:'8px', padding:'10px',
            font:'14px/20px Inter, system-ui, sans-serif', color:'#fff' });
        layer.append(content);
        content.append(tools);
        const area = document.createElement('div');
        Object.assign(area.style, { flex:'1', minHeight:'0', overflow:'auto', background:'#040404' });
        area.append(screen);
        function button(text, handler) {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = text;
            b.onclick = handler;
            Object.assign(b.style,{ padding:'8px 12px', background:'#292929', color:'#fff', border:'0',
                font:'inherit', borderRadius:'6px', cursor:'pointer' });
            b.onpointerenter = () => { if (!b.disabled) b.style.background = '#525252'; };
            b.onpointerleave = () => { b.style.background = '#292929'; };
            tools.append(b);
            return b;
        }
        let percent = 100;
        const status = document.createElement('span');
        status.setAttribute('role','status');
        Object.assign(status.style, { color:'#c2c2c2', fontVariantNumeric:'tabular-nums', marginRight:'auto' });
        function zoom(change) {
            percent = Math.max(100, Math.min(300, percent + change));
            screen.style.width = screen.style.height = percent + '%';
            screen.style.maxWidth = screen.style.maxHeight = 'none';
            status.textContent = percent + '%';
            smaller.disabled = percent === 100;
            larger.disabled = percent === 300;
            for (const b of [smaller,larger]) b.style.opacity = b.disabled ? '.5' : '1';
        }
        const smaller = button('缩小', () => zoom(-25));
        const larger = button('放大', () => zoom(25));
        zoom(0);
        tools.append(status);
        if (document.fullscreenEnabled) {
            const toggle = button('全屏', async () => {
                try {
                    if (document.fullscreenElement === content) await document.exitFullscreen();
                    else await content.requestFullscreen();
                } catch { status.textContent = '全屏不可用'; }
            });
            content.onfullscreenchange = () => {
                toggle.textContent = document.fullscreenElement === content ? '退出全屏' : '全屏';
            };
        }
        button('返回会议', closeView);
        content.append(area);
        document.body.append(layer);
        layer.onclose = () => { if (view === overlay) closeView(); };
        let timeout;
        try {
            layer.showModal();
            select(desktop, id);
            await Promise.race([screen.play(), new Promise((_, reject) => {
                timeout = setTimeout(() => reject(Error('no screen frames')), 8000);
            })]);
            if (floating && view === overlay) {
                await screen.requestPictureInPicture();
                screen.onleavepictureinpicture = layer.onclose;
            }
        } catch (error) {
            if (view === overlay) closeView();
            throw error;
        } finally { clearTimeout(timeout); }
    }

    async function handle(room, command, data) {
        enter(room);
        if (command === 'preferences') {
            for (const value of [data.voice,data.share,data.attenuation]) validGain(value,1);
            preferences = { voice:data.voice, share:data.share, attenuation:data.attenuation };
            duck = data.duck === true;
            if (!duck) duckUntil = 0;
            if (data.reset) levels.clear();
            render(true);
        } else if (command === 'duck') {
            duck = data === true;
            if (!duck) duckUntil = 0;
            render(true);
        } else if (command === 'receive') {
            validGain(data.value, 1);
            const { owner, kind } = routeFor(data.id);
            const member = lastMix?.people.get(owner);
            const endpoint = lastMix?.people.get(data.id);
            if (!member || !endpoint || data.id === lastMix.self
                || (data.identity != null && (identity(endpoint) !== data.identity || data.owner !== owner))
                || (room.getParticipantById && (room.getParticipantById(data.id) !== endpoint
                    || room.getParticipantById(owner) !== member))) throw Error('participant changed');
            levels.set(owner, { ...levels.get(owner), member, [kind]:data.value });
            render();
        } else if (['detach','watch','pop'].includes(command)) {
            const id = typeof data === 'string' ? data : data.id;
            const member = room.getParticipantById(id);
            if (!member || id === lastMix?.self || lastMix?.people.get(id) !== member
                || (typeof data !== 'string' && (identity(member) !== data.identity
                    || routeFor(id).owner !== data.owner))) throw Error('screen source changed');
            if (command === 'detach') detach(room,data);
            else await watch(room,id,command === 'pop');
        } else if (command === 'endView') {
            if (overlay?.nonce && overlay.nonce === data) closeView();
        } else if (command === 'gain') {
            const mic = room.getLocalAudioTrack();
            if (!mic || mic === desktopAudio()) throw Error('microphone unavailable');
            await sendGain(mic, data);
        } else throw Error('unsupported media command');
    }

    function matchTrack(stat, tracks) {
        const kind = stat.kind || stat.mediaType;
        const candidates = tracks.filter(({id,track}) => {
            const raw = track.getTrack();
            return raw && raw.readyState !== 'ended' && (!kind || !raw.kind || raw.kind === kind)
                && (!track.getParticipantId || track.getParticipantId() === id);
        });
        const byId = stat.trackIdentifier ? candidates.filter(t => t.track.getTrack().id === stat.trackIdentifier) : [];
        const bySsrc = Number.isFinite(stat.ssrc) ? candidates.filter(t => t.track.getSsrc?.() === stat.ssrc) : [];
        if (stat.trackIdentifier && byId.length !== 1) return;
        if (bySsrc.length > 1 || (byId.length && bySsrc.length && byId[0] !== bySsrc[0])) return;
        return byId[0] || bySsrc[0];
    }
    let sampling = 0;
    async function stats(room, tracks) {
        const sample = ++sampling;
        const current = () => {
            const connection = room.getActivePeerConnection?.();
            return connection?.peerconnection || connection;
        };
        const key = current();
        const unavailable = () => {
            if (sample === sampling) previous.clear();
            return [];
        };
        if (!key || !tracks.length || ['failed','closed','disconnected'].includes(key.connectionState)) return unavailable();
        if (key !== connectionKey) {
            previous.clear();
            connectionKey = key;
        }
        let timeout, report;
        try {
            const reader = key.getStats ? key : room.getActivePeerConnection();
            report = await Promise.race([reader.getStats(), new Promise(resolve => {
                timeout = setTimeout(resolve, 600);
            })]);
        } catch { return unavailable(); }
        finally { clearTimeout(timeout); }
        if (!report || key !== current() || sample !== sampling || key !== connectionKey) return unavailable();
        const rows = [], live = new Set();
        const samples = [...report.values()];
        const fallback = samples.filter(s => s.type === 'candidate-pair' && s.state === 'succeeded' && s.nominated);
        for (const s of samples) {
            if (s.type !== 'inbound-rtp') continue;
            const match = matchTrack(s, tracks);
            if (!match) continue;
            const { id, track } = match;
            const selected = report.get(s.transportId)?.selectedCandidatePairId;
            const pair = selected ? report.get(selected) : fallback.length === 1
                && (!fallback[0].transportId || fallback[0].transportId === s.transportId) ? fallback[0] : undefined;
            const rtt = pair?.type === 'candidate-pair' && (!pair.state || pair.state === 'succeeded')
                ? pair.currentRoundTripTime : undefined;
            const source = track.getSourceName?.();
            const identity = JSON.stringify([s.id, s.ssrc, id, source, track.getTrack().id]);
            const before = previous.get(identity);
            const elapsed = s.timestamp - before?.timestamp;
            function rate(field, scale) {
                if (!Number.isFinite(s.timestamp) || !Number.isFinite(before?.timestamp) || !(elapsed > 0) || !Number.isFinite(s[field]) || !Number.isFinite(before[field])) return;
                const delta = s[field] - before[field];
                if (delta >= 0) return Math.round(scale * delta / elapsed);
            }
            live.add(identity);
            previous.set(identity, { timestamp:s.timestamp, bytesReceived:s.bytesReceived, framesDecoded:s.framesDecoded });
            const kind = s.kind || s.mediaType;
            rows.push({ id, source, type:kind === 'audio' ? 'audio' : track.getVideoType?.() || kind,
                width:s.frameWidth, height:s.frameHeight, fps:Number.isFinite(s.framesPerSecond)
                    ? s.framesPerSecond : rate('framesDecoded',1000),
                kbps:rate('bytesReceived',8), lost:s.packetsLost,
                rtt:Number.isFinite(rtt) && rtt >= 0 ? Math.round(rtt * 1000) : undefined });
        }
        for (const id of previous.keys()) if (!live.has(id)) previous.delete(id);
        return rows;
    }
    return { handle, tick, stats, enter, reset, forget, local, level, identity, speaking, isScreen, shareGain };
}
module.exports = createMedia;
