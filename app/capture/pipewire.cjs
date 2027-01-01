const fs = require('node:fs');
const { randomUUID } = require('node:crypto');

const props = object => object?.info?.props || {};
const serial = object => props(object)['object.serial'];
const kind = (object, type) => object?.type === 'PipeWire:Interface:' + type;
const positive = n => Number.isSafeInteger(n) && n > 0;

// Exclude the browser, every renderer, audio service, pop-up and descendant.
// Never infer ownership from a mutable application name or a Pulse proxy PID.
function external(pid, excluded) {
    return isDescendant(pid,excluded)===false;
}
function isDescendant(pid, excluded) {
    try {
        if (!positive(pid) || pid === 1) return;
        if (fs.readlinkSync('/proc/' + pid + '/exe') === fs.readlinkSync('/proc/self/exe')) return true;
        for (let depth = 0; depth < 64 && pid > 1; depth++) {
            if (excluded.has(pid)) return true;
            const stat = fs.readFileSync('/proc/' + pid + '/stat','utf8');
            pid = Number(stat.slice(stat.lastIndexOf(')')+2).split(' ')[1]);
        }
        if (pid===1) return false;
    } catch { /* Unknown ownership is not external. */ }
}

function stereo(graph, links, monitor=false) {
    const channels = new Set();
    for (const link of links) {
        const p = props(link);
        const out = graph.get(p['link.output.port']);
        const input = graph.get(p['link.input.port']);
        const channel = props(out)['audio.channel'];
        if (link.info.state !== 'active' || Boolean(props(out)['port.monitor'])!==monitor
            || props(out)['node.id'] !== p['link.output.node'] || props(input)['node.id'] !== p['link.input.node']
            || props(input)['audio.channel'] !== channel) return false;
        channels.add(channel);
    }
    return links.length === 2 && channels.has('FL') && channels.has('FR');
}

// Only the server credential identifies the proxy. Cross-check both claims
// about the local playback process, its actual executable and its lifetime.
// Never accept a remote Pulse connection, a recorder, or a virtual relay.
function pulseOwner(c,p,allowed) {
    const pid = c['application.process.id'];
    const proxy = c['pipewire.sec.pid'];
    if (!positive(pid) || pid===proxy || pid!==p['application.process.id']
        || c['pulse.server.type']!=='unix' || !allowed(pid) || !allowed(proxy)) return;
    try {
        const binary = fs.statSync('/proc/'+proxy+'/exe');
        const trusted = fs.statSync('/usr/bin/pipewire-pulse');
        const proc = '/proc/'+pid;
        const name = fs.readlinkSync(proc+'/exe').split('/').pop();
        if (binary.dev!==trusted.dev || binary.ino!==trusted.ino || trusted.uid!==fs.statSync('/usr/bin').uid || (trusted.mode&0o022)
            || fs.statSync(proc).uid!==process.getuid() || name!==c['application.process.binary']
            || name!==p['application.process.binary']) return;
        const stat = fs.readFileSync(proc+'/stat','utf8');
        return stat.slice(stat.lastIndexOf(')')+2).split(' ')[19];
    } catch { return; }
}

function sources(graph, allowed, compatible=false) {
    const all = Array.from(graph.values());
    return all.flatMap(node => {
        const p = props(node);
        if (!kind(node,'Node') || p['media.class'] !== 'Stream/Output/Audio' || node.info.state !== 'running'
            || !positive(serial(node)) || p['node.virtual'] || p['stream.capture.sink'] || p['node.link-group']) return [];
        const client = graph.get(p['client.id']);
        const c = props(client);
        const pulse = c['client.api']==='pipewire-pulse';
        if (pulse && !compatible) return [];
        const pid = c[pulse?'application.process.id':'pipewire.sec.pid'];
        const start = pulse ? pulseOwner(c,p,allowed) : '';
        if (pulse && !start) return [];
        if (!kind(client,'Client') || c['pipewire.protocol'] !== 'protocol-native'
            || c['pipewire.sec.uid'] !== process.getuid() || !positive(pid) || !positive(serial(client))
            || c['application.process.id'] !== pid
            || (p['application.process.id'] != null && p['application.process.id'] !== pid)
            || !allowed(pid)) return [];
        // A filter, loopback or recording client is not an independent playback source.
        if (all.some(n => {
            if (!kind(n,'Node') || props(n)['media.class']==='Stream/Output/Audio') return false;
            const owner = props(graph.get(props(n)['client.id']));
            return owner['pipewire.sec.pid']===pid || (owner['client.api']==='pipewire-pulse'
                && owner['application.process.id']===pid);
        })) return [];
        const routes = all.filter(n => kind(n,'Link') && props(n)['link.output.node'] === node.id
            && props(graph.get(props(n)['link.input.node']))['media.class'] === 'Audio/Sink');
        if (!stereo(graph,routes)) return [];
        const sink = graph.get(props(routes[0])['link.input.node']);
        if (props(routes[1])['link.input.node'] !== sink.id || !positive(serial(sink))) return [];
        return [{ id:node.id, serial:serial(node), owner:serial(client), pid, start, pulse, sink:serial(sink),
            routes:routes.map(serial).sort().join(',') }];
    });
}

function verified(graph, tap) {
    const target=graph.get(tap.source.id);
    if (!kind(target,'Node') || serial(target)!==tap.source.serial ||
        props(target)['media.class']!==(tap.source.mix?'Audio/Sink':'Stream/Output/Audio')) return false;
    const list = Array.from(graph.values());
    const node = list.find(n => kind(n,'Node') && props(n)['node.name'] === tap.name);
    if (!node) return false;
    const p = props(node);
    if (p['media.class'] !== 'Stream/Input/Audio' || p['target.object'] !== tap.source.serial
        || props(graph.get(p['client.id']))['pipewire.sec.pid'] !== tap.pid
        || !['node.dont-fallback','node.dont-move','node.dont-reconnect','stream.dont-remix'].every(k => p[k] === true)) {
        throw Error('unverified recorder');
    }
    const links = list.filter(n => kind(n,'Link') && props(n)['link.input.node'] === node.id);
    if (links.some(n => props(n)['link.output.node'] !== tap.source.id)) throw Error('unexpected link');
    if (Boolean(tap.source.mix)!==Boolean(p['stream.capture.sink'])) throw Error('wrong capture mode');
    if (!stereo(graph,links,tap.source.mix) || node.info.state !== 'running') return false;
    const signature = [serial(node), ...links.map(serial).sort()].join(',');
    if (tap.signature && tap.signature !== signature) throw Error('link replaced');
    tap.signature = signature;
    return true;
}

// pw-dump -m emits complete JSON arrays separated by newlines.
function monitor(stream, update, fail) {
    let pending = '';
    stream.setEncoding('utf8');
    stream.on('data', chunk => {
        pending += chunk;
        try {
            if (pending.length > 16*1024*1024) throw Error('graph too large');
            let end;
            while ((end = pending.indexOf('\n]\n')) !== -1) {
                const batch = JSON.parse(pending.slice(0,end+2));
                pending = pending.slice(end+3);
                update(batch);
            }
        } catch { fail('无法验证 PipeWire 音频连接，已停止共享。'); }
    });
}

// A compatibility prompt needs relevant playback, not just a proxy client.
// Bind the choice to this exact sink, its monitor ports and playback routes.
function playback(graph, own) {
    const all = [...graph.values()];
    const links = all.filter(n=>kind(n,'Link') && n.info.state==='active');
    const outputs = [];
    let excluded=0, proxy=0, virtual=0;
    for (const sink of all) {
        const p=props(sink);
        if (!kind(sink,'Node') || p['media.class']!=='Audio/Sink' || !positive(serial(sink))
            || sink.info.state!=='running') continue;
        const routes = links.filter(n=>props(n)['link.input.node']===sink.id);
        const nodes = new Set(routes.map(n=>graph.get(props(n)['link.output.node'])));
        let playing=false;
        for (const n of nodes) {
            const a=props(n), c=props(graph.get(a['client.id']));
            if (!kind(n,'Node') || n.info.state!=='running' || a['media.class']!=='Stream/Output/Audio') continue;
            const pulse=c['client.api']==='pipewire-pulse';
            if ([a['application.process.id'],c['application.process.id'],c['pipewire.sec.pid']].some(own)) {
                excluded++;
                continue;
            }
            playing=true;
            if (a['node.virtual'] || a['node.link-group'] || a['stream.capture.sink']) virtual++;
            else if (pulse) proxy++;
        }
        if (!playing || [...nodes].some(n=>String(props(n)['media.class']).startsWith('Audio/Source'))) continue;
        const ports = all.filter(n=>kind(n,'Port') && props(n)['node.id']===sink.id
            && props(n)['port.monitor']===true && props(n)['port.direction']==='out');
        if (ports.length!==2 || ports.map(n=>props(n)['audio.channel']).sort().join()!=='FL,FR'
            || ![...ports,...routes].every(n=>positive(serial(n)))) continue;
        const name = [p['node.description'],p['node.nick'],p['node.name']].find(s=>typeof s==='string' && s.trim());
        if (!name) continue;
        const label=name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' ').trim().slice(0,100);
        if (!label) continue;
        // On hardware sinks a jack/profile switch may keep the same node.
        // Bind active output routes, never mixer levels or volume changes.
        const device=graph.get(p['device.id']);
        const active=(device?.info?.params?.Route || []).filter(r=>r.direction==='Output')
            .map(r=>[r.device,r.index]).sort();
        const route=JSON.stringify([p['device.id'],serial(device),p['device.profile.device'],active]);
        outputs.push({mix:true,id:sink.id,serial:serial(sink),label,route,
            ports:ports.map(serial).sort().join(),routes:routes.map(serial).sort().join()});
    }
    return {outputs,excluded,proxy,virtual};
}

function pipewire({launch,input,ready,fail,excluded,signal,trace=()=>{},choose,en=false}) {
    const graph = new Map(), taps = [];
    const t=(zh,english)=>en?english:zh;
    const changed=t('播放流或输出设备已改变，请重新授权系统声音。','Playback or output changed. Authorize audio again.');
    const cancelled=t('已取消系统声音共享。','System audio sharing cancelled.');
    const invalid=t('无法验证声音连接，已停止共享声音。','Cannot verify the audio connection. Audio stopped.');
    let live=false, output, timer, started=false, mode;
    const defaultSink=()=>[...graph.values()].find(o=>o.props?.['metadata.name']==='default')
        ?.metadata?.find(item=>item.key==='default.audio.sink')?.value?.name;
    const blocked=()=>new Set([process.pid,...excluded()]);
    const eligible=compat=>{
        const deny=blocked();
        return sources(graph,pid=>external(pid,deny),compat);
    };
    function inspect() {
        const deny=blocked();
        return playback(graph,pid=>positive(pid) && (deny.has(pid) || isDescendant(pid,deny)));
    }
    function start(list,type) {
        if (!list.length || list.length>12) return fail(invalid);
        mode=type;
        for (const source of list) {
            const name='plus-'+randomUUID();
            const child=launch('/usr/bin/pw-cat',['--remote=pipewire-0','--record','--raw','--rate=48000','--channels=2',
                '--channel-map=FL,FR','--format=s16','--latency=20ms','--target='+source.serial,
                '--properties','{ node.name = '+name+' node.dont-fallback = true node.dont-move = true'
                  +' node.dont-reconnect = true stream.dont-remix = true'+(source.mix?' stream.capture.sink = true':'')+' }','-']);
            taps.push({name,source,pid:child.pid});
            input(child.stdout);
        }
    }
    const matches=(a,b)=>Object.keys(a).every(key=>a[key]===b[key]);
    async function decide() {
        if (signal.aborted) return;
        const native=eligible(false);
        const {proxy,virtual,excluded:count}=inspect();
        trace('PW_SCAN','excluded='+Math.min(count,9999)+' proxy='+Math.min(proxy,9999)+' virtual='+Math.min(virtual,9999));
        if (native.length) return start(native,'ISOLATED');
        if (!proxy && !virtual) {
            trace(count?'PW_SELF':'NO_SOURCE');
            return fail(count?t('只有会议播放声音。请先播放其他应用。','Only meeting audio is playing. Start playback in another app.')
                :t('没有可验证的播放流。请先播放声音。','No eligible playback. Start audio first.'));
        }
        trace(proxy?'PROXY':'PW_VIRTUAL');
        if (!choose) return fail(invalid);
        if (!await choose(null) || signal.aborted) return fail(cancelled);
        // Re-evaluate the graph after each modal. Never silently substitute
        // another route for the selected output.
        const list=eligible(true);
        if (list.length) return start(list,'PW_APP');
        const {outputs,proxy:stillProxy,virtual:stillVirtual}=inspect();
        if (!outputs.length || !(stillProxy || stillVirtual)) return fail(changed);
        const serial=await choose(outputs.map(({serial,label})=>({serial,label})));
        if (signal.aborted || !serial) return fail(cancelled);
        const selected=outputs.find(s=>s.serial===serial);
        if (!selected || eligible(true).length || !inspect().outputs.some(s=>matches(selected,s))) return fail(changed);
        start([selected],'PW_MIX');
    }
    signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
    const watch=launch('/usr/bin/pw-dump',['-m','--remote=pipewire-0']);
    monitor(watch.stdout,batch=>{
        if (signal.aborted) return;
        for (const item of batch) {
            if (item.info===null) graph.delete(item.id);
            else graph.set(item.id,item);
        }
        if (!started) {
            // One bounded settling interval. Graph churn cannot extend it.
            if (!timer) timer=setTimeout(()=>{
                started=true;
                output=defaultSink();
                decide().catch(()=>fail(invalid));
            },650);
            return;
        }
        if (defaultSink()!==output) return fail(changed);
        if (!taps.length) return;
        const candidates=mode==='PW_MIX'?inspect().outputs:eligible(mode==='PW_APP');
        if (taps.some(t=>!candidates.some(s=>matches(t.source,s)))) return fail(changed);
        if (taps.every(t=>verified(graph,t))) {
            if (!live) { live=true; trace(mode); ready(mode); }
        } else if (live) fail(invalid);
    },()=>fail(invalid));
}
module.exports={pipewire,sources,verified,external,playback};
