// Serialized with the bridge. No room, participant or WebRTC identifiers leave
// this closure. The local series number only disambiguates counter lifetimes.
module.exports = function createMeetingStats(createNetwork) {
    const seen = new WeakSet();
    let network = createNetwork(seen), call, retiredTimestamp;
    const optional = fn => {
        try { return fn(); } catch { return undefined; }
    };
    const base = () => optional(() => window.APP?.store?.getState()?.['features/base/conference']);
    const identity = room => optional(() => room.getMeetingUniqueId?.());

    function clear() {
        // Redux may still contain the last meeting's timestamp during a
        // room transition. Wait for a new value or an observed reset.
        retiredTimestamp = call?.startedAtMs ?? retiredTimestamp;
        call = undefined;
        network = createNetwork(seen);
    }

    function enter(room) {
        const meeting = identity(room);
        if (call && (call.room !== room || (meeting && call.meeting && call.meeting !== meeting))) clear();
        if (call) {
            call.meeting ||= meeting;
            return;
        }
        call = { room, meeting, series:Math.floor(Math.random() * 2 ** 48),
            joinedMs:0, sharingMs:0, startedAtMs:null, meetingMs:null,
            tick:performance.now(), wall:Date.now() };
    }

    function snapshot(phase, info) {
        return { phase, series:call?.series ?? null, startedAtMs:call?.startedAtMs ?? null,
            meetingMs:call?.meetingMs ?? null, joinedMs:call ? Math.floor(call.joinedMs) : null,
            sharingMs:call ? Math.floor(call.sharingMs) : null,
            participantCount:null, isModerator:null, network:info };
    }

    function offline(room, ended, interrupted) {
        const state = base();
        if (ended || (call && (room !== call.room || !interrupted || state?.leaving === room))) clear();
        if (!state?.conferenceTimestamp) retiredTimestamp = undefined;
        if (call) {
            call.connected = call.sending = false;
            return snapshot('reconnecting',network.sample(room,null,performance.now(),true));
        }
        const joining = !ended && state?.joining;
        return snapshot(joining ? 'connecting' : 'idle',network.sample(null,null,performance.now(),false));
    }

    function joined(room, local, reading) {
        const tick = performance.now();
        const info = network.sample(room,reading,tick,false);
        const elapsed = tick - call.tick;
        // Only credit a bounded interval observed at both ends. A wall-clock
        // correction cannot change attendance or silently add a night of sleep.
        const connected = info.status !== 'offline';
        const sending = local.screenSender === true || local.shareAudioSender === true;
        if (connected && call.connected && elapsed > 0 && elapsed <= 5000) {
            call.joinedMs += elapsed;
            if (sending && call.sending) call.sharingMs += elapsed;
        }
        call.connected = connected;
        call.sending = sending;
        call.tick = tick;
        if (elapsed > 0) call.wall += elapsed;

        // Jitsi's MUC disco value can be text despite Redux's numeric type.
        // Never substitute a local join timestamp or another room's Redux state.
        const state = base();
        const value = state?.conference === room && state.conferenceTimestamp;
        const stamp = typeof value === 'string' && /^\d{13}$/.test(value) ? Number(value) : value;
        if (state?.conference === room && !value) retiredTimestamp = undefined;
        if (call.startedAtMs === null && Number.isSafeInteger(stamp) && stamp !== retiredTimestamp
            && stamp >= 1e12 && stamp <= call.wall) {
            call.startedAtMs = stamp;
        }
        if (call.startedAtMs !== null) call.meetingMs = Math.floor(call.wall - call.startedAtMs);
        const result = snapshot(connected ? 'joined' : 'reconnecting',info);
        const count = optional(() => room.getParticipantCount?.());
        const moderator = optional(() => room.isModerator?.());
        if (Number.isSafeInteger(count) && count > 0) result.participantCount = count;
        if (typeof moderator === 'boolean') result.isModerator = moderator;
        return result;
    }
    return { enter, joined, offline, read:(...args) => network.read(...args) };
};
