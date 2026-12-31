// Serialized into the guest. Only the raw track from the system audio graph
// can be selected. Sending and receiving have different Opus parameters.
function shareSender(current, raw, target) {
    let previous, writing, rejected, generation = 0;
    function connection() {
        const link = current()?.getActivePeerConnection?.();
        const pc = link?.peerconnection || link;
        if (!pc || ['closed','disconnected','failed'].includes(pc.connectionState)) return;
        const matches = pc.getTransceivers?.().filter(t => t.sender.track === raw
            && ['sendonly','sendrecv'].includes(t.currentDirection));
        if (raw.readyState !== 'live' || matches?.length !== 1) return;
        return {pc,transceiver:matches[0]};
    }
    function constrain(sender, peerLimit) {
        const params = sender.getParameters();
        const entry = params.encodings?.length === 1 && params.encodings[0];
        if (!entry || entry.active === false) return;
        const requested = target.kbps * 1000;
        const bps = Math.min(requested,peerLimit ?? Infinity);
        if (Number.isInteger(requested) && requested >= 24000 && requested <= 256000
            && !(entry.maxBitrate <= bps) && !writing && rejected !== sender) {
            entry.maxBitrate = bps;
            // Don't block capture on encoder configuration. Confirm by reading
            // the encoding back on a later poll, including after P2P/JVB changes.
            writing = sender.setParameters(params)
                .catch(() => { rejected = sender; }).finally(() => { writing = undefined; });
            return;
        }
        return entry.maxBitrate;
    }
    function negotiation(pc, mid, codec) {
        // opus/48000/2 is also used for mono. Only inspect the selected
        // payload's receive preference in the current *remote* audio section.
        if (mid == null || codec?.mimeType?.toLowerCase() !== 'audio/opus'
            || !Number.isInteger(codec.payloadType)) return {};
        const sections = pc.currentRemoteDescription?.sdp?.split(/^m=/m) || [];
        const lines = sections.map(s => s.split(/\r?\n/)).find(s =>
            /^audio [1-9]/.test(s[0]) && s.includes('a=mid:' + mid));
        if (!lines) return {};
        const prefix = 'a=fmtp:' + codec.payloadType + ' ';
        const fmtp = lines.find(line => line.startsWith(prefix))?.slice(prefix.length) || '';
        const params = new Map(fmtp.split(';').map(item => item.trim().split('=')));
        const peerLimit = Number(params.get('maxaveragebitrate'));
        return {stereo:params.get('stereo') === '1',
            peerLimit:Number.isInteger(peerLimit) && peerLimit >= 6000 && peerLimit <= 510000 ? peerLimit : undefined};
    }
    return async function sample() {
        const ticket = ++generation;
        let timer;
        try {
            const active = connection();
            if (!active) { previous = undefined; return; }
            const {pc,transceiver} = active;
            const {sender,mid} = transceiver;
            const report = await Promise.race([sender.getStats(),new Promise(resolve => {
                timer = setTimeout(resolve,400);
            })]);
            if (ticket !== generation || connection()?.transceiver !== transceiver) return;
            const rows = report && [...report.values()].filter(row => row.type === 'outbound-rtp' && row.kind === 'audio');
            if (rows?.length !== 1) { previous = undefined; return; }
            const row = rows[0];
            const result = negotiation(pc,mid,report.get(row.codecId));
            result.cap = constrain(sender,result.peerLimit);
            const elapsed = row.timestamp - previous?.timestamp;
            const delta = row.bytesSent - previous?.bytesSent;
            if (sender === previous?.sender && row.ssrc === previous.ssrc && row.id === previous.id
                && elapsed > 0 && Number.isFinite(delta) && delta >= 0) result.kbps = Math.round(delta * 8 / elapsed);
            previous = {sender,id:row.id,ssrc:row.ssrc,bytesSent:row.bytesSent,timestamp:row.timestamp};
            return result;
        } catch {
            if (ticket === generation) previous = undefined;
        } finally { clearTimeout(timer); }
    };
}
module.exports = shareSender;
