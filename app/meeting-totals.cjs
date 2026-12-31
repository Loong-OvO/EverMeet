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

// Each renderer reports cumulative counters. Only carry them across a series
// boundary, never add a repeated poll or forget a guest on a missed poll.
function ledger() {
    let series, carry = {};
    const totals = {};
    function update(key, data) {
        if (key !== series) {
            series = key;
            carry = { ...totals };
        }
        for (const field of ['sentBytes','receivedBytes','sharingMs','joinedMs']) {
            const value = data.network[field] ?? data[field];
            if (value == null) continue;
            const next = numeric((carry[field] ?? 0) + value);
            if (next !== null) totals[field] = Math.max(totals[field] ?? 0,next);
        }
    }
    return { totals, update };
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
            data.joinedMs = main.totals.joinedMs ?? null;
            data.sharingMs = main.totals.sharingMs ?? null;
            data.network.sentBytes = main.totals.sentBytes ?? null;
            data.network.receivedBytes = main.totals.receivedBytes ?? null;
            previous = { ...data, series:primary.series, network:{ ...data.network } };
            if (independent?.series !== primary.series) guest = endpoint(independent);
            if (knownStart && guest?.startedAtMs && knownStart !== guest.startedAtMs) guest = null;
            if (guest && active(guest.phase)) shares.update(independent.series,guest);
        }
        const rate = key => {
            const primaryRate = data.network[key];
            if (!guest || !active(guest.phase)) return primaryRate;
            return primaryRate === null || guest.network[key] === null ? null : sum(primaryRate,guest.network[key]);
        };
        const total = {
            upBps:rate('upBps'), downBps:rate('downBps'),
            sentBytes:sum(data.network.sentBytes,shares.totals.sentBytes ?? null),
            receivedBytes:sum(data.network.receivedBytes,shares.totals.receivedBytes ?? null),
            sharingMs:sum(data.sharingMs,shares.totals.sharingMs ?? null)
        };
        return { ...data, guest, total };
    }
    return { update, reset, reconnect:() => { retry = Boolean(previous); } };
};
