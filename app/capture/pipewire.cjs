const fs = require('node:fs');
const { randomUUID } = require('node:crypto');

const props = object => object?.info?.props || {};
const serial = object => props(object)['object.serial'];
const kind = (object, type) => object?.type === 'PipeWire:Interface:' + type;
const positive = n => Number.isSafeInteger(n) && n > 0;

// Exclude the browser, every renderer, audio service, pop-up and descendant.
// Never infer ownership from a mutable application name or a Pulse proxy PID.
function external(pid, excluded) {
    try {
        if (!positive(pid) || pid === 1) return false;
        if (fs.readlinkSync('/proc/' + pid + '/exe') === fs.readlinkSync('/proc/self/exe')) return false;
        for (let depth = 0; depth < 64 && pid > 1; depth++) {
            if (excluded.has(pid)) return false;
            const stat = fs.readFileSync('/proc/' + pid + '/stat','utf8');
            pid = Number(stat.slice(stat.lastIndexOf(')')+2).split(' ')[1]);
        }
        return pid === 1;
    } catch { return false; }
}

function stereo(graph, links) {
    const channels = new Set();
    for (const link of links) {
        const p = props(link);
        const out = graph.get(p['link.output.port']);
        const input = graph.get(p['link.input.port']);
        const channel = props(out)['audio.channel'];
        if (link.info.state !== 'active' || props(out)['port.monitor']
            || props(out)['node.id'] !== p['link.output.node'] || props(input)['node.id'] !== p['link.input.node']
            || props(input)['audio.channel'] !== channel) return false;
        channels.add(channel);
    }
    return links.length === 2 && channels.has('FL') && channels.has('FR');
}

function sources(graph, allowed) {
    const all = Array.from(graph.values());
    return all.flatMap(node => {
        const p = props(node);
        if (!kind(node,'Node') || p['media.class'] !== 'Stream/Output/Audio' || node.info.state !== 'running'
            || !positive(serial(node)) || p['node.virtual'] || p['stream.capture.sink'] || p['node.link-group']) return [];
        const client = graph.get(p['client.id']);
        const c = props(client);
        const pid = c['pipewire.sec.pid'];
        if (!kind(client,'Client') || c['pipewire.protocol'] !== 'protocol-native'
            || c['pipewire.sec.uid'] !== process.getuid() || !positive(pid) || !positive(serial(client))
            || c['application.process.id'] !== pid || c['client.api'] === 'pipewire-pulse'
            || (p['application.process.id'] != null && p['application.process.id'] !== pid)
            || !allowed(pid)) return [];
        // A filter, loopback or recording client is not an independent playback source.
        if (all.some(n => kind(n,'Node') && props(graph.get(props(n)['client.id']))['pipewire.sec.pid'] === pid
            && props(n)['media.class'] !== 'Stream/Output/Audio')) return [];
        const routes = all.filter(n => kind(n,'Link') && props(n)['link.output.node'] === node.id
            && props(graph.get(props(n)['link.input.node']))['media.class'] === 'Audio/Sink');
        if (!stereo(graph,routes)) return [];
        const sink = graph.get(props(routes[0])['link.input.node']);
        if (props(routes[1])['link.input.node'] !== sink.id || !positive(serial(sink))) return [];
        return [{ id:node.id, serial:serial(node), owner:serial(client), pid, sink:serial(sink),
            routes:routes.map(serial).sort().join(',') }];
    });
}

function verified(graph, tap) {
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
    if (!stereo(graph,links) || node.info.state !== 'running') return false;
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

function pipewire({ launch, input, ready, fail, excluded, signal, trace=()=>{} }) {
    const graph = new Map();
    const taps = [];
    let live = false, sink;
    const watch = launch('/usr/bin/pw-dump', ['-m','--remote=pipewire-0']);
    monitor(watch.stdout, batch => {
        if (signal.aborted) return;
        for (const item of batch) {
            if (item.info === null) graph.delete(item.id);
            else graph.set(item.id,item);
        }
        const metadata = Array.from(graph.values()).find(o => o.props?.['metadata.name'] === 'default');
        const output = metadata?.metadata?.find(item => item.key === 'default.audio.sink')?.value?.name;
        if (taps.length && output !== sink) return fail('默认音频输出已改变，请重新授权系统声音。');
        sink = output;
        const blocked = new Set([process.pid,...excluded()]);
        const eligible = sources(graph,pid => external(pid,blocked));
        if (!taps.length) {
            if (!eligible.length) {
                const proxy = Array.from(graph.values()).some(o=>props(o)['client.api']==='pipewire-pulse'
                    && Array.from(graph.values()).some(n=>props(n)['client.id']===o.id && n.info?.state==='running'
                        && props(n)['media.class']==='Stream/Output/Audio'));
                trace(proxy?'PROXY':'NO_SOURCE');
                return fail(proxy ? '检测到代理播放，无法安全排除会议回放，请使用原生 PipeWire 立体声。'
                    : '没有可验证的原生 PipeWire 立体声播放流。请先播放声音，代理或混音输出不支持。');
            }
            if (eligible.length > 12) return fail('播放流过多，请减少后重新授权。');
            for (const source of eligible) {
                const name = 'plus-' + randomUUID();
                const child = launch('/usr/bin/pw-cat', ['--remote=pipewire-0','--record','--raw','--rate=48000','--channels=2',
                    '--channel-map=FL,FR','--format=s16','--latency=20ms','--target=' + source.serial,
                    '--properties','{ node.name = ' + name + ' node.dont-fallback = true node.dont-move = true'
                        + ' node.dont-reconnect = true stream.dont-remix = true }', '-']);
                taps.push({ name, source, pid:child.pid });
                input(child.stdout);
            }
            return;
        }
        if (taps.some(tap => !eligible.some(s => Object.keys(s).every(key => s[key] === tap.source[key])))) {
            return fail('播放流或输出设备已改变，请重新授权系统声音。');
        }
        if (taps.every(t => verified(graph,t))) {
            if (!live) { live = true; trace('ISOLATED'); ready(); }
        } else if (live) fail('PipeWire 隔离连接已断开，已停止共享。');
    }, fail);
}
module.exports = { pipewire, sources, verified, external };
