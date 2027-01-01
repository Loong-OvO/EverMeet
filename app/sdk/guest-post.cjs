const {TransportFailure,envelope} = require('./transport.cjs');

function classify(error) {
    if (error instanceof TransportFailure) {
        const {kind,status,unsent}=error;
        if (kind==='http' && [401,403].includes(status)) return {cause:'denied',status};
        const transient = ['connect','reset','timeout','truncated'].includes(kind)
            || (kind==='http' && [502,503,504].includes(status));
        return {cause:kind,status,transient,unsent};
    }
    switch (error?.message) {
    case 'BOSH_REQUEST': return {cause:'request'};
    case 'FOCUS_SCOPE': return {cause:'scope'};
    case 'BOSH_RESPONSE': return {cause:'response',status:200};
    case 'BOSH_AUTH': return {cause:'auth',status:200};
    case 'BOSH_TERMINATED': return {cause:'terminated',status:200};
    default: return {cause:'local'};
    }
}

// Strophe owns the retry schedule. Match its two concurrent requests by
// exact bytes, including RID and SID. A restarted XHR may race the original
// HTTPS POST, so share that result instead of issuing another POST.
function guestPosts({pipe,active,published,trace,halt}) {
    const entries = new Map();
    let next;
    const stale = ()=>new Response(null,{status:410});
    async function post(req) {
        const started=performance.now();
        const sid=pipe.hasSid;
        const phase=!sid?'opening':published()?'published':'joining';
        let entry, retry=0;
        function report(code,cause,status,result) {
            const ms=Math.min(999999999,Math.round(performance.now()-started));
            trace(code,`POST ${phase} ${cause} status=${status||0} ms=${ms} hasSid=${sid?'yes':'no'} retry=${retry} ${result}`);
        }
        try {
            const body=Buffer.from(await req.arrayBuffer());
            if (!active()) return stale();
            if (!body.length || body.length>2*1024*1024) throw Error('BOSH_REQUEST');
            const root=envelope(body.toString(),'BOSH_REQUEST');
            const raw=root.getAttribute('rid');
            const rid=Number(raw);
            if (!/^(0|[1-9]\d{0,15})$/.test(raw) || !Number.isSafeInteger(rid)) throw Error('BOSH_REQUEST');
            entry=entries.get(rid);
            if (entry) {
                if (!entry.body.equals(body)) throw Error('BOSH_REQUEST');
                if (entry.pending) {
                    const response=await entry.pending;
                    return active()?response.clone():stale();
                }
                if (entry.done) return entry.done.clone();
                retry=1;
            } else {
                // Allow a pair to arrive in reverse order, never reuse an
                // evicted RID or replace an opening with a different request.
                if (next===undefined) next=rid;
                if (rid<next || rid>next+1 || (!sid && entries.size)
                    || [...entries.values()].filter(e=>!e.done).length>=2) throw Error('BOSH_REQUEST');
                entry={body};
                entries.set(rid,entry);
                while (entries.has(next)) next++;
                for (const [key,item] of entries) if (item.done && key<next-2) entries.delete(key);
            }
            entry.pending=pipe.post(body).then(response=>{
                if (!active()) return stale();
                entry.done=response;
                if (retry) report('GUEST_RECOVERED','ok',200,'recovered');
                return response;
            },error=>{
                if (!active()) return stale();
                const {cause,status,transient,unsent}=classify(error);
                if (!retry && transient && (sid || unsent) && root.getAttribute('type')!=='terminate') {
                    report('GUEST_RETRY',cause,status,'retry');
                    return new Response(null,{status:503});
                }
                report('GUEST_POST',cause,status,retry && transient?'exhausted':'stop');
                halt(cause);
                return stale();
            });
            const response=await entry.pending;
            entry.pending=undefined;
            return active()?response.clone():stale();
        } catch (error) {
            if (active()) {
                const {cause,status}=classify(error);
                report('GUEST_POST',cause,status,'stop');
                halt(cause);
            }
            return stale();
        }
    }
    return post;
}
module.exports={guestPosts};
