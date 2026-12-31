// Evaluate cumulative inbound payload counters, not transport traffic. No
// inbound media is attached by the guest. A positive baseline alone may
// predate the bridge constraint. Confirm growth on the same connection.
function receiveGuard() {
    let connection, previous = new Map(), suspect = false;
    function sample(pc, rows, confirmation = false) {
        const changed = pc !== connection;
        const next = new Map(), detail = {audio:0,video:0,other:0,baseline:0};
        let candidate = false;
        if (changed) {
            previous.clear();
            suspect = false;
            connection = pc;
        }
        for (const row of rows) {
            if (row.type !== 'inbound-rtp') continue;
            const bytes = row.bytesReceived;
            if (bytes === 0 || bytes === undefined && !row.packetsReceived) continue;
            if (!Number.isSafeInteger(bytes) || bytes < 0 || !row.id || !['audio','video'].includes(row.kind)) {
                return {...detail,action:'invalid'};
            }
            const key = row.id;
            if (next.has(key) || next.size >= 128) return {...detail,action:'invalid'};
            const prior = previous.get(key);
            next.set(key,bytes);
            const delta = prior === undefined || bytes < prior ? bytes : bytes-prior;
            if (!delta) continue;
            const mime = rows.find(r=>r.type==='codec' && r.id===row.codecId)?.mimeType;
            if (/^(audio\/(CN|telephone-event)|video\/(rtx|ulpfec|flexfec-03))$/i.test(mime)) {
                detail.other+=delta;
                continue;
            }
            // Even low-energy audio is media. Never use volume as evidence of isolation.
            if (prior === undefined || bytes < prior) detail.baseline+=bytes;
            else detail[row.kind]+=delta;
            candidate=true;
        }
        previous=next;
        const action = !candidate ? 'idle' : suspect ? 'receiving' : 'verify';
        // An extra fast check can prove sustained traffic early. A quiet
        // check alone cannot clear suspicion: low-rate sources may only
        // send one packet per regular stats interval.
        if (!confirmation || candidate) suspect=candidate;
        return {...detail,action};
    }
    return sample;
}
module.exports = {receiveGuard};
