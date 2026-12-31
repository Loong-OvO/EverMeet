// Sent as source only to the meeting's main frame.
function createMedia() {
    const levels = new Map(), previous = new Map(), routes = new Map();
    let duck = false, duckUntil = 0, volume = 1, binding = '', lastRoom, overlay;
    function gainFor(track) {
        const context = new AudioContext();
        let source;
        const node = context.createGain();
        const output = context.createMediaStreamDestination();
        node.gain.value = volume;
        return {
            node, context, isEnabled: source => source === track,
            startEffect(stream) {
                source?.disconnect();
                source = context.createMediaStreamSource(stream);
                source.connect(node).connect(output);
                context.resume();
                return output.stream;
            },
            stopEffect() { source?.disconnect(); node.disconnect(); },
            dispose() { context.close(); }
        };
    }

    function choose(room, id) {
        const participant = room.getParticipantById(id);
        const desktop = participant?.getTracks().find(t => t.getVideoType() === 'desktop' && !t.isMuted());
        if (!desktop) throw Error('screen unavailable');
        return desktop.getTrack();
    }

    async function watch(room, id, floating) {
        const track = choose(room,id);
        overlay?.remove();
        const layer = overlay = document.createElement('dialog');
        const screen = document.createElement('video');
        screen.muted = true;
        screen.srcObject = new MediaStream([track]);
        Object.assign(layer.style, { width:'96vw', height:'92vh', background:'#10132a', color:'white', padding:'10px', border:'0' });
        Object.assign(screen.style, { width:'100%', height:'100%', objectFit:'contain' });
        const area = document.createElement('div');
        Object.assign(area.style, { overflow:'auto', height:'calc(100% - 44px)' });
        area.append(screen);
        function button(text, handler) {
            const b = document.createElement('button');
            b.textContent = text;
            b.onclick = handler;
            Object.assign(b.style,{ padding:'8px', marginRight:'8px', background:'#98e8d3', color:'#102733', borderRadius:'6px' });
            layer.append(b);
        }
        let percent = 100;
        function zoom(change) {
            percent = Math.max(100, Math.min(300, percent + change));
            screen.style.width = screen.style.height = percent + '%';
            screen.style.maxWidth = screen.style.maxHeight = 'none';
        }
        button('缩小', () => zoom(-25));
        button('放大', () => zoom(25));
        button('全屏', () => layer.requestFullscreen().catch(() => {}));
        button('返回会议', () => layer.close());
        layer.append(area);
        document.body.append(layer);
        layer.showModal();
        layer.onclose = () => {
            screen.srcObject = null;
            layer.remove();
        };
        layer.valid = () => {
            try { return track.readyState === 'live' && choose(room,id) === track; }
            catch { return false; }
        };
        await screen.play();
        if (floating) {
            await screen.requestPictureInPicture();
            screen.onleavepictureinpicture = () => layer.close();
        }
    }

    async function handle(room, command, data) {
        if (command === 'bind') {
            if (data !== binding) {
                room.setLocalParticipantProperty('plusShare', data);
                binding = data;
            }
        } else if (command === 'duck') duck = data;
        else if (command === 'receive') levels.set(data.id, data.value);
        else if (command === 'watch' || command === 'pop') await watch(room,data,command === 'pop');
        else if (command === 'gain') {
            const mic = room.getLocalAudioTrack();
            if (!mic || mic.isMuted()) throw Error();
            if (!mic._streamEffect) {
                const effect = gainFor(mic);
                try { await mic.setEffect(effect); } catch (e) { effect.dispose(); throw e; }
            }
            const effect = mic._streamEffect;
            if (!effect?.node || !effect?.context) throw Error();
            volume = data;
            effect.node.gain.setTargetAtTime(volume, effect.context.currentTime, .04);
        } else throw Error();
    }

    function tick(room, participants, owners, self) {
        if (room !== lastRoom) {
            levels.clear();
            previous.clear();
            routes.clear();
            lastRoom = room;
            binding = '';
        }
        if (overlay && !overlay.valid()) { overlay.close(); overlay = undefined; }
        const live = new Set(participants.map(p => p.getId()));
        for (const id of levels.keys()) if (!live.has(id)) levels.delete(id);
        const now = performance.now();
        if (duck && participants.some(p => !Object.hasOwn(owners,p.getId()) && p.getId() !== self
            && p.getTracks().some(t => t.isAudioTrack() && !t.isMuted() && t.audioLevel > .035))) duckUntil = now + 1200;
        const used = new Set();
        for (const participant of participants) {
            const id = participant.getId();
            for (const track of participant.getTracks().filter(t => t.isAudioTrack())) {
                for (const el of track.containers || []) {
                    const target = id === self ? 0 : (levels.get(id) ?? 1)
                        * (duck && now < duckUntil && Object.hasOwn(owners,id) ? .25 : 1);
                    used.add(el);
                    if (target === 1 && !routes.has(el)) continue;
                    if (!routes.has(el)) routes.set(el, { base:el.volume, value:el.volume });
                    const route = routes.get(el);
                    if (Math.abs(el.volume - route.value) > .001) route.base = el.volume;
                    route.value = target === 0 ? 0 : route.value + (target * route.base - route.value) * .24;
                    el.volume = Math.min(1, Math.max(0, route.value));
                }
            }
        }
        for (const [element,route] of routes) if (!used.has(element)) {
            element.volume = route.base;
            routes.delete(element);
        }
    }
    async function stats(room, tracks) {
        const connection = room.getActivePeerConnection?.();
        if (!connection?.getStats) return [];
        const report = await connection.getStats();
        const rows = [];
        let rtt;
        for (const s of report.values()) {
            if (s.type === 'candidate-pair' && s.state === 'succeeded' && s.nominated && Number.isFinite(s.currentRoundTripTime)) {
                rtt = Math.round(s.currentRoundTripTime * 1000);
            }
        }
        const live = new Set();
        for (const s of report.values()) {
            if (s.type !== 'inbound-rtp') continue;
            const match = tracks.find(({track}) => (s.trackIdentifier && track.getTrack()?.id === s.trackIdentifier) || (Number.isFinite(s.ssrc) && track.getSsrc?.() === s.ssrc));
            if (!match) continue;
            const before = previous.get(s.id);
            const elapsed = s.timestamp - before?.timestamp;
            const rate = 8 * (s.bytesReceived - before?.bytesReceived) / elapsed;
            live.add(s.id);
            previous.set(s.id, { timestamp:s.timestamp, bytesReceived:s.bytesReceived });
            rows.push({ id:match.id, type:match.track.getVideoType() || s.kind, width:s.frameWidth, height:s.frameHeight,
                fps:s.framesPerSecond, kbps:elapsed > 0 && Number.isFinite(rate) && rate >= 0 ? Math.round(rate) : undefined,
                lost:s.packetsLost, rtt });
        }
        for (const id of previous.keys()) if (!live.has(id)) previous.delete(id);
        return rows;
    }
    return { handle, tick, stats };
}
module.exports = createMedia;
