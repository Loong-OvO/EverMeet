// Host-side adapter for the existing media poll. Treat both page snapshots as
// untrusted. Never forward arbitrary keys, strings, IDs or raw statistics.
const numeric = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
const oneOf = (value, values) => values.includes(value) ? value : null;
const sum = (a,b) => a === null && b === null ? null : numeric((a ?? 0) + (b ?? 0));
const active = phase => phase === 'joined' || phase === 'reconnecting';

function endpoint(input) {
    const phase = oneOf(input?.phase,['idle','connecting','joined','reconnecting']);
    if (!phase || (active(phase) && numeric(input.series) === null)) return null;
    const raw = input.network || {};
    const status = oneOf(raw.status,['live','offline','stale']) ?? 'unknown';
    const live = phase === 'joined' && status === 'live';
    const current = key => live ? numeric(raw[key]) : null;
    const measured = value => active(phase) ? numeric(value) : null;
    const stamp = measured(input.startedAtMs);
    const startedAtMs = stamp >= 1e12 && stamp < 1e13 ? stamp : null;
    return {
        phase, startedAtMs, meetingMs:startedAtMs === null ? null : measured(input.meetingMs),
        joinedMs:measured(input.joinedMs), sharingMs:measured(input.sharingMs),
        participantCount:measured(input.participantCount),
        isModerator:active(phase) && typeof input.isModerator === 'boolean' ? input.isModerator : null,
        network:{
            status:status === 'live' && !live ? 'unknown' : status,
            type:oneOf(raw.type,['bluetooth','cellular','ethernet','wifi','wimax']),
            path:oneOf(raw.path,['P2P','JVB']),
            upBps:current('upBps'), downBps:current('downBps'), rttMs:current('rttMs'),
            availableUpBps:current('availableUpBps'), availableDownBps:current('availableDownBps'),
            sentBytes:measured(raw.sentBytes), receivedBytes:measured(raw.receivedBytes),
            jitterMs:current('jitterMs'),
            lossPct:live && Number.isFinite(raw.lossPct) && raw.lossPct >= 0 && raw.lossPct <= 100 ? raw.lossPct : null
        }
    };
}

// Keep only numeric high-water marks per renderer series. A previously
// observed series may reappear. Its counters are cumulative, not a delta.
// Re-evaluate guest membership if the meeting start becomes known later.
function ledger() {
    const records = new Map();
    function update(key,data) {
        const entry = records.get(key) || {};
        entry.start ??= data.startedAtMs;
        for (const field of ['sentBytes','receivedBytes','sharingMs','joinedMs']) {
            const value = data.network[field] ?? data[field];
            if (value != null) entry[field] = Math.max(entry[field] ?? 0,value);
        }
        records.set(key,entry);
        return entry.start;
    }
    function count(field,start) {
        let result = null;
        for (const entry of records.values()) {
            if (start && entry.start && start !== entry.start) continue;
            if (entry[field] != null) result = (result ?? 0) + entry[field];
        }
        return numeric(result);
    }
    return { count, update };
}

module.exports = function createMeetingTotals() {
    let main, shares, previous, retry, knownStart;
    function reset() {
        main = ledger();
        shares = ledger();
        previous = null;
        retry = false;
        knownStart = null;
    }
    reset();

    function update(primary, independent) {
        let data = endpoint(primary), guest = null;
        if (!data || !active(data.phase)) {
            if (data && !retry) reset();
            if (previous) {
                data = endpoint({ ...previous, phase:'reconnecting', participantCount:null, isModerator:null,
                    network:{ ...previous.network, status:'stale' } });
            } else if (!data) return null;
        } else {
            if (previous && ((primary.series !== previous.series && !retry)
                || (knownStart && data.startedAtMs && knownStart !== data.startedAtMs))) reset();
            knownStart ??= data.startedAtMs;
            retry = false;
            main.update(primary.series,data);
            data.joinedMs = main.count('joinedMs');
            data.sharingMs = main.count('sharingMs');
            data.network.sentBytes = main.count('sentBytes');
            data.network.receivedBytes = main.count('receivedBytes');
            previous = { ...data, series:primary.series, network:{ ...data.network } };
            if (independent?.series !== primary.series) guest = endpoint(independent);
            if (guest && active(guest.phase)) {
                const start = shares.update(independent.series,guest);
                if (knownStart && start && knownStart !== start) guest = null;
            }
        }
        const rate = key => {
            const primaryRate = data.network[key];
            if (!guest || !active(guest.phase)) return primaryRate;
            return primaryRate === null || guest.network[key] === null ? null : sum(primaryRate,guest.network[key]);
        };
        const total = {
            upBps:rate('upBps'), downBps:rate('downBps'),
            sentBytes:sum(data.network.sentBytes,shares.count('sentBytes',knownStart)),
            receivedBytes:sum(data.network.receivedBytes,shares.count('receivedBytes',knownStart)),
            sharingMs:sum(data.sharingMs,shares.count('sharingMs',knownStart))
        };
        return { ...data, guest, total };
    }
    return { update, reset, reconnect:() => { retry = Boolean(previous); } };
};
