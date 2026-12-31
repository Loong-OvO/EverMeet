// Serialized into the conference page. Keep raw reports and PC identities here.
module.exports = function createNetwork(seen) {
    const peers = new WeakMap();
    const maxGap = 5000;
    const bytes = { sentBytes:null, receivedBytes:null };
    let lastPeer, lastTick, sampled = false;
    const count = n => Number.isSafeInteger(n) && n >= 0;
    const valid = n => Number.isFinite(n) && n >= 0;
    const down = pc => [pc?.connectionState,pc?.iceConnectionState]
        .some(state => ['failed','disconnected','closed'].includes(state));

    function active(room) {
        const link = room?.getActivePeerConnection?.();
        return link?.peerconnection || link;
    }

    // media.stats needs stable PC identity for rate deltas and re-checks it
    // after awaiting getStats. Give it a read-only view of the same request.
    async function read(room, tracks, trackStats) {
        const link = room.getActivePeerConnection?.();
        const pc = link?.peerconnection || link;
        if (!pc || down(pc)) return { stats:await trackStats(room,tracks), pc };
        let peer = peers.get(pc);
        if (!peer) {
            // A page can reuse a PC across a room reset. Its first absolute
            // counts then include the previous call, so start with a baseline.
            peer = { rebase:seen.has(pc), counters:new Map(), inbound:new Map(), getStats:() => peer.pending };
            seen.add(pc);
            peers.set(pc,peer);
        }
        if (!peer.pending) {
            const reader = pc.getStats ? pc : link;
            let timer;
            peer.pending = Promise.race([
                Promise.resolve().then(() => reader.getStats()),
                new Promise(resolve => { timer = setTimeout(resolve,600); })
            ]).catch(() => null).finally(() => {
                clearTimeout(timer);
                peer.pending = null;
            });
        }
        const view = { getActivePeerConnection:() => active(room) === pc ? peer : null };
        const [report,stats] = await Promise.all([peer.pending,trackStats(view,tracks).catch(() => [])]);
        return { stats, report, pc };
    }

    // Only transport bytes enter the totals. Candidate pairs, RTP (including
    // simulcast), remote reports and playback copies describe overlapping data.
    function transport(peer, rows, continuous, tick) {
        let up = 0, down = 0, advanced = false;
        const ids = new Set();
        for (const row of rows) {
            if (ids.has(row.id)) continue;
            ids.add(row.id);
            const counters = peer.counters.get(row.id) || {};
            if (!valid(row.timestamp) || row.timestamp <= counters.timestamp) {
                up = down = null;
                continue;
            }
            advanced = true;
            const elapsed = row.timestamp - counters.timestamp;
            function add(rate, key, value) {
                if (!count(value)) return null;
                const before = counters[key];
                counters[key] = { value, tick };
                // A new PC owns its counters. A rewind on an existing PC
                // re-baselines just that direction without subtracting traffic.
                const delta = value - (before?.value ?? (peer.rebase ? value : 0));
                bytes[key] = (bytes[key] ?? 0) + Math.max(0,delta);
                if (rate === null || !continuous || before?.tick !== lastTick || elapsed > maxGap
                    || counters.pair !== row.selectedCandidatePairId || delta < 0) return null;
                return rate + 8000 * delta / elapsed;
            }
            up = add(up,'sentBytes',row.bytesSent);
            down = add(down,'receivedBytes',row.bytesReceived);
            counters.timestamp = row.timestamp;
            counters.pair = row.selectedCandidatePairId;
            peer.counters.set(row.id,counters);
        }
        return { advanced, upBps:up === null ? null : Math.round(up), downBps:down === null ? null : Math.round(down) };
    }

    function quality(peer, rows, continuous) {
        const next = new Map();
        let received = 0, lost = 0, jitterMs = null;
        for (const row of rows) {
            if (row.type !== 'inbound-rtp' || !count(row.packetsReceived) || next.has(row.id)) continue;
            const before = peer.inbound.get(row.id);
            next.set(row.id,{ packets:row.packetsReceived, lost:row.packetsLost, ssrc:row.ssrc });
            if (!continuous || !before || row.ssrc !== before.ssrc) continue;
            const packets = row.packetsReceived - before.packets;
            if (packets > 0 && valid(row.jitter)) jitterMs = Math.max(jitterMs ?? 0, Math.round(row.jitter * 1000));
            if (packets < 0 || !count(row.packetsLost) || !count(before.lost) || row.packetsLost < before.lost) continue;
            received += packets;
            lost += row.packetsLost - before.lost;
        }
        peer.inbound = next;
        return { jitterMs, lossPct:received + lost ? Math.round(10000 * lost / (received + lost)) / 100 : null };
    }

    function sample(room, reading, tick, interrupted) {
        const result = { ...bytes, status:'unknown', type:null, path:null,
            upBps:null, downBps:null, rttMs:null, availableUpBps:null, availableDownBps:null,
            jitterMs:null, lossPct:null };
        const previous = lastPeer;
        lastPeer = undefined;
        try {
            const type = navigator.connection?.type;
            if (['bluetooth','cellular','ethernet','wifi','wimax'].includes(type)) result.type = type;
            const pc = active(room);
            const p2p = pc && room.isP2PActive?.();
            if (typeof p2p === 'boolean') result.path = p2p ? 'P2P' : 'JVB';
            if (interrupted || down(pc) || navigator.onLine === false || type === 'none') {
                result.status = 'offline';
                return result;
            }
            if (sampled) result.status = 'stale';
            if (!pc || pc !== reading?.pc || !reading.report) return result;
            const peer = peers.get(pc);
            const rows = [...reading.report.values()];
            const transports = rows.filter(r => r.type === 'transport' && typeof r.id === 'string'
                && !['new','connecting','closed','failed'].includes(r.dtlsState));
            const continuous = peer === previous && tick > lastTick && tick - lastTick <= maxGap;
            const { advanced, upBps, downBps } = transport(peer,transports,continuous,tick);
            if (!advanced) return result;
            const ids = new Set(transports.map(t => t.selectedCandidatePairId));
            const pair = ids.size === 1 && !ids.has(undefined) && reading.report.get(transports[0].selectedCandidatePairId);
            if (pair?.type === 'candidate-pair' && pair.state === 'succeeded') {
                if (valid(pair.currentRoundTripTime)) result.rttMs = Math.round(pair.currentRoundTripTime * 1000);
                if (valid(pair.availableOutgoingBitrate)) result.availableUpBps = Math.round(pair.availableOutgoingBitrate);
                if (valid(pair.availableIncomingBitrate)) result.availableDownBps = Math.round(pair.availableIncomingBitrate);
            }
            if (!transports.some(t => count(t.bytesSent) || count(t.bytesReceived))
                && result.rttMs === null && result.availableUpBps === null && result.availableDownBps === null) return result;
            const reception = quality(peer,rows,continuous);
            lastPeer = peer;
            lastTick = tick;
            sampled = true;
            return { ...result, ...bytes, ...reception, upBps, downBps, status:'live' };
        } catch {
            // Optional web APIs or stats rows may be unavailable on other deployments.
            return result;
        }
    }
    return { read, sample };
};
