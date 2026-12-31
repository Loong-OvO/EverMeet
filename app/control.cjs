const { sameOrigin } = require('./policy.cjs');

async function invoke(wc, origin, command, data) {
    if (!wc || wc.isDestroyed() || !sameOrigin(wc.getURL(), origin)) throw Error();
    // Prevent a suspended tab or an unresolved page promise from stalling the host poll.
    let timeout;
    try {
        return await Promise.race([
            wc.executeJavaScript('window.plusCall(...' + JSON.stringify([command, data]) + ')',
                !['state','mix','bind','preferences','endView'].includes(command)),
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

const profiles = {
    document: [2560,1440,8], balanced:[1920,1080,20], cinema:[1920,1080,24], game:[1280,720,60]
};
function preset(options = {}) {
    let [width,height,fps] = profiles[options.mode] || profiles.balanced;
    if (options.mode === 'custom') {
        width = Number(options.width); height = Number(options.height); fps = Number(options.fps);
        if (![width,height,fps].every(Number.isInteger) || width < 640 || width > 3840
            || height < 360 || height > 2160 || fps < 1 || fps > 60) throw Error();
    }
    return { width,height,fps, tone: options.tone === true };
}
module.exports.bindings = bindings;
module.exports.preset = preset;
