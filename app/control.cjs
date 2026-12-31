const { sameOrigin } = require('./policy.cjs');

async function invoke(wc, origin, command, data) {
    if (!wc || wc.isDestroyed() || !sameOrigin(wc.getURL(), origin)) throw Error();
    // Prevent a suspended tab or an unresolved page promise from stalling the host poll.
    let timeout;
    try {
        return await Promise.race([
            wc.executeJavaScript('window.plusCall(...' + JSON.stringify([command, data]) + ')',
                !['state','mix','bind','preferences','endView','hasDesktop'].includes(command)),
            new Promise((_, reject) => {
                timeout = setTimeout(() => reject(Error('conference timeout')),
                    ['state','mix','bind'].includes(command) ? 4000 : 15000);
            })
        ]);
    } finally { clearTimeout(timeout); }
}

function recentRoom(target) {
    if (!target.remember || !/^\/[a-zA-Z0-9_-]{1,48}$/.test(new URL(target.href).pathname)) return;
    return { href: target.href, name: target.name };
}

module.exports = { invoke, recentRoom };

// A single party cannot bind another participant by copying their display name or presence.
function bindings(members) {
    const owners = {};
    const valid = /^[a-zA-Z0-9_-]{1,64}$/;
    for (const item of members) {
        if (typeof item.link !== 'string' || !valid.test(item.id)) continue;
        const [version, role, id, nonce, extra] = item.link.split(':');
        if (version !== '1' || role !== 'guest' || extra !== undefined || !valid.test(id) || id === item.id
            || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(nonce)) continue;
        if (members.some(m => m.id === id && m.link === '1:owner:' + item.id + ':' + nonce)) {
            Object.defineProperty(owners,item.id,{ value:id, enumerable:true });
        }
    }
    return owners;
}

const profiles = require('./quality.js');
function preset(options = {}) {
    const mode = options.mode ?? 'balanced';
    if (mode !== 'custom' && !Object.hasOwn(profiles, mode)) throw Error('unknown preset');
    let [width,height,fps,hint] = profiles[mode] || profiles.balanced;
    let kbps;
    if (mode === 'custom') {
        const integer = (value,min,max) => {
            if (!['number','string'].includes(typeof value) || !/^\d+$/.test(String(value))
                || Number(value) < min || Number(value) > max) throw Error('invalid target');
            return Number(value);
        };
        width = integer(options.width,640,3840);
        height = integer(options.height,360,2160);
        fps = integer(options.fps,1,60);
        hint = options.hint ?? (fps < 15 ? 'detail' : 'motion');
        if (!['detail','motion'].includes(hint)) throw Error('invalid hint');
        if (options.kbps != null && options.kbps !== '') kbps = integer(options.kbps,100,50000);
    }
    return { width,height,fps,hint, ...(kbps ? {kbps} : {}), tone: options.tone === true };
}
module.exports.bindings = bindings;
module.exports.preset = preset;
