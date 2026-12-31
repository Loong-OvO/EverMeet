const { sameOrigin } = require('./policy.cjs');

async function invoke(wc, origin, command, data) {
    if (!wc || wc.isDestroyed() || !sameOrigin(wc.getURL(), origin)) throw Error();
    return wc.executeJavaScript('window.plusCall(...' + JSON.stringify([command, data]) + ')', true);
}

function recentRoom(target) {
    if (!target.remember || !/^\/[a-zA-Z0-9_-]{1,48}$/.test(new URL(target.href).pathname)) return;
    return { href: target.href, name: target.name };
}

module.exports = { invoke, recentRoom };
