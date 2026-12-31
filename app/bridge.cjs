// Runs inside the unprivileged conference page. No Electron bindings.
function attach(preferred, createMedia, createMeetingStats, createNetwork) {
    const media = createMedia();
    const meeting = createMeetingStats(createNetwork);
    const devices = navigator.mediaDevices;
    if (preferred.audioinput || preferred.videoinput) {
        const acquire = devices.getUserMedia.bind(devices);
        const initial = { ...preferred };
        devices.getUserMedia = async constraints => {
            const first = await acquire(constraints);
            const available = await devices.enumerateDevices().catch(() => []);
            const next = { ...constraints };
            let change = false;
            for (const track of first.getTracks()) {
                const kind = track.kind + "input";
                // A preflight preference applies once. Never redirect a later in-call switch.
                const label = initial[kind];
                delete initial[kind];
                const matches = available.filter(d => d.kind === kind && d.label && d.label === label);
                if (matches.length !== 1 || constraints[track.kind]?.deviceId?.exact) continue;
                const [match] = matches;
                if (match.deviceId && match.deviceId !== track.getSettings().deviceId) {
                    next[track.kind] = { ...constraints[track.kind], deviceId: { exact:match.deviceId } };
                    change = true;
                }
            }
            if (!change) return first;
            first.getTracks().forEach(t => t.stop());
            return acquire(next);
        };
    }
    const current = () => window.APP?.conference?._room
        || window.APP?.store?.getState()?.['features/base/conference']?.conference;
    // The main process verifies both peers' presence. Never infer a relationship from a display name.
    const linkPattern = /^1:(owner|guest):([a-zA-Z0-9_-]{1,64}):([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/;
    const linkOf = p => {
        const value = p.getProperty?.('plusShare');
        return typeof value === 'string' && value !== session?.rejected && linkPattern.test(value) ? value : undefined;
    };
    let sink, session, revoked;
    const listen = (source, event, fn) => {
        if (!source?.addEventListener) return;
        source.addEventListener(event, fn);
        session.clean.push(() => source.removeEventListener(event, fn));
    };
    function unbind() {
        if (!session?.link) return;
        revoked = session.link;
        if (session.role === 'guest') {
            try { window.plusShare?.('stop'); } catch { /* The guest window is also destroyed by the host. */ }
        }
        // LJM processes present keys only. Removing the key alone leaves remote cached values intact.
        session.room.setLocalParticipantProperty('plusShare', '');
        session.link = session.role = session.peer = session.expected = undefined;
        session.confirmed = false;
    }
    function rejectPartner() {
        // Keep the main call and unrelated playback intact. Hide a stale echo from the
        // host's two-way check until it closes this guest, even if presence recovers.
        session.rejected = session.expected;
        unbind();
    }
    function reset() {
        if (!session) return;
        const old = session;
        for (const remove of old.clean) remove();
        try { unbind(); } catch { /* Signalling may already be gone. */ }
        media.reset();
        session = undefined;
    }
    function start(room, id) {
        const active = session = { room, id, clean:[] };
        media.enter(room);
        function lost() {
            if (session !== active) return;
            active.lost = true;
            try { unbind(); } catch { /* The next state read will invalidate the guest. */ }
            media.reset();
        }
        for (const event of ['left','kicked']) {
            listen(room, 'conference.' + event, () => {
                active.ended = true;
                lost();
            });
        }
        for (const event of ['failed','connectionInterrupted','suspendDetected']) {
            listen(room, 'conference.' + event, lost);
        }
        for (const event of ['connectionDisconnected','connectionFailed']) {
            listen(room.getConnection?.(), 'connection.' + event, lost);
        }
        function partnerLost() {
            if (active.role !== 'owner') return lost();
            try { rejectPartner(); } catch { lost(); }
        }
        listen(room, 'conference.userLeft', endpoint => {
            media.forget(endpoint);
            if (endpoint === active.peer) partnerLost();
        });
        listen(room, 'conference.participant_property_changed', (p, key, before, value) => {
            if (key === 'plusShare' && p.getId() === active.peer && active.confirmed && value !== active.expected) partnerLost();
        });
        listen(room, 'conference.audioLevelsChanged', (endpoint, level) => media.speaking(endpoint, level));
    }
    function bind(value) {
        if (value === '') return unbind();
        const match = typeof value === 'string' && linkPattern.exec(value);
        if (!match || match[2] === session.id || value === revoked || (session.link && value !== session.link)) {
            throw Error('invalid or expired share binding');
        }
        const [,role,peer,nonce] = match;
        const { room, id } = session;
        if (value !== session.link || (room.getLocalParticipantProperty && room.getLocalParticipantProperty('plusShare') !== value)) {
            room.setLocalParticipantProperty('plusShare', value);
        }
        session.rejected = undefined;
        session.link = value;
        session.role = role;
        session.peer = peer;
        session.expected = '1:' + (role === 'guest' ? 'owner' : 'guest') + ':' + id + ':' + nonce;
        if (role === 'owner') media.tick(room, room.getParticipants(), {}, peer);
    }
    function offline() {
        const room = current();
        const meetingStats = meeting.offline(room,session?.ended,
            Boolean(session?.lost || room?.isConnectionInterrupted?.()));
        reset();
        return { joined:false, meetingStats };
    }
    const list = async () => (await devices.enumerateDevices()).map(d => ({
        kind: d.kind, id: d.deviceId, label: d.label
    }));
    window.plusCall = async (command, data) => {
        const { conference: client, store } = window.APP || {};
        const room = current();
        const id = room?.isJoined() && room.myUserId();
        if (!id || !client || room.isConnectionInterrupted?.() || session?.lost
            || (session && (session.room !== room || session.id !== id))) {
            if (command === 'state') return offline();
            throw Error('conference unavailable');
        }
        if (!session) start(room, id);
        const active = session;
        if (command === 'state') {
            meeting.enter(room);
            if (!active.applied) {
                active.applied = true;
                if (data?.audiooutput) sink = (await list().catch(() => [])).find(d =>
                    d.kind === 'audiooutput' && d.label === data.audiooutput)?.id;
            }
            if (sink) {
                for (const el of document.querySelectorAll('audio')) {
                    if (el.sinkId !== sink) el.setSinkId(sink).catch(() => { sink = undefined; });
                }
            }
            const tracks = room.getParticipants().flatMap(p => p.getTracks().map(track => ({ id:p.getId(), track })));
            const reading = await meeting.read(room,tracks,media.stats).catch(() => ({ stats:[] }));
            if (session !== active) return { joined:false };
            if (active.lost || current() !== room || !room.isJoined() || room.myUserId() !== id
                || room.isConnectionInterrupted?.()) return offline();
            const participants = room.getParticipants();
            if (active.link) {
                const peer = participants.find(p => p.getId() === active.peer);
                const mutual = peer && linkOf(peer) === active.expected && (!room.getLocalParticipantProperty
                    || room.getLocalParticipantProperty('plusShare') === active.link);
                if (active.confirmed && !mutual) {
                    if (active.role !== 'owner') return offline();
                    rejectPartner();
                }
                active.confirmed = Boolean(mutual);
            }
            const local = media.local(room, active.role === 'guest');
            return {
                ...local, stats:reading.stats, meetingStats:meeting.joined(room,local,reading),
                joined:true, id, bindingConfirmed:Boolean(active.confirmed),
                transport:room.getActivePeerConnection?.() && typeof room.isP2PActive === 'function'
                    ? room.isP2PActive() ? 'P2P' : 'JVB' : undefined,
                mic: !client.isLocalAudioMuted(), camera: !client.isLocalVideoMuted(),
                members: participants.map(p => ({
                    id:p.getId(), name:String(p.getDisplayName() || '未命名').slice(0,96), link:linkOf(p),
                    screen:p.getTracks().some(media.isScreen),
                    audio:p.getTracks().some(t => t.isAudioTrack() && !t.isMuted()),
                    identity:media.identity(p), receive:media.level(p.getId())
                }))
            };
        }
        const hasDesktop = () => room.getLocalTracks().some(media.isScreen)
            || Boolean(store.getState()['features/base/tracks']?.some(t =>
                t.local && t.jitsiTrack?.getVideoType?.() === 'desktop' && !t.jitsiTrack.isMuted()));
        switch (command) {
        case 'hasDesktop': return hasDesktop();
        case 'primaryShare': {
            // Use the web client's own startScreenShareFlow, including its
            // moderator/disabled checks. Do not synthesize a generic keypress.
            const state = store.getState();
            const action = state['features/keyboard-shortcuts']?.shortcuts?.get('D');
            if (active.role === 'guest' || hasDesktop()
                || action?.helpDescription !== 'keyboardShortcuts.toggleScreensharing') throw Error('no desktop action');
            action.handler();
            return;
        }
        case 'mic': return void client.toggleAudioMuted();
        case 'camera': return void client.toggleVideoMuted();
        case 'people':
            return void store.dispatch({ type: store.getState()['features/participants-pane'].isOpen
                ? 'PARTICIPANTS_PANE_CLOSE' : 'PARTICIPANTS_PANE_OPEN' });
        case 'chat': return void store.dispatch({ type: store.getState()['features/chat'].isOpen ? 'CLOSE_CHAT' : 'OPEN_CHAT' });
        case 'hangup': return void client.hangup(false);
        case 'devices': {
            const audio = room.getLocalAudioTrack?.();
            const camera = room.getLocalTracks().find(t => t.getVideoType?.() === 'camera');
            const selected = {
                audioinput:audio?.getDeviceId?.(), videoinput:camera?.getDeviceId?.(),
                audiooutput:sink || document.querySelector('audio')?.sinkId
            };
            return (await list()).map(d => ({ ...d, selected:Boolean(d.id && d.id === selected[d.kind]) }));
        }
        case 'device': {
            const found = (await list()).find(d => d.kind === data.kind && d.id === data.id);
            if (!found) throw Error();
            if (found.kind === 'audioinput') await client.onAudioDeviceChanged(found.id);
            if (found.kind === 'videoinput') await client.onVideoDeviceChanged(found.id);
            if (found.kind === 'audiooutput') {
                await Promise.all(Array.from(document.querySelectorAll('audio'), el => el.setSinkId(found.id)));
                sink = found.id;
            }
            break;
        }
        case 'bind': return bind(data);
        case 'mix': return media.tick(room, room.getParticipants(), data.owners,
            active.role === 'owner' ? active.peer : data.self);
        case 'shareGain':
            if (active.role !== 'guest' || !active.confirmed) throw Error('unconfirmed guest');
            return media.shareGain(room, data);
        case 'gain':
            if (active.role === 'guest' || client.isLocalAudioMuted()) throw Error('microphone unavailable');
            return media.handle(room, command, data);
        default: return media.handle(room,command,data);
        }
    };
}
// Keep the host's existing two-argument install and inject only local functions.
const createMeetingStats = require('./meeting-stats.cjs');
const createNetwork = require('./meeting-network.cjs');
module.exports = (preferred, media) => attach(preferred, media, createMeetingStats, createNetwork);
module.exports.toString = () =>
    `(preferred, media) => (${attach})(preferred, media, ${createMeetingStats}, ${createNetwork})`;

// For the host before navigation. LJM's startSilent disables RTP in both directions.
// Keep the guest WebContents muted and deny microphone/camera independently.
module.exports.guestAddress = function guestAddress(address, profile, hasAudio = profile.tone === true || profile.systemAudio === true) {
    const url = new URL(address);
    const options = new URLSearchParams(url.hash.slice(1));
    if (hasAudio === true) {
        options.delete('config.startSilent');
        // Local maxaveragebitrate constrains the other direction. Apply the
        // requested send limit on the dedicated RTCRtpSender instead.
        options.set('config.audioQuality',JSON.stringify({stereo:profile.audio?.stereo !== false}));
    }
    if (Number.isInteger(profile.fps) && profile.fps >= 1 && profile.fps <= 60) {
        options.set('config.desktopSharingFrameRate', JSON.stringify({ max:profile.fps }));
    }
    url.hash = options.toString().replaceAll('+', '%20');
    return url.href;
};
