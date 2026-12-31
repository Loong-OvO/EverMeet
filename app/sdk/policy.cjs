const fs = require('node:fs');
const { randomUUID } = require('node:crypto');

function canonical(origin) {
    try {
        const url = new URL(origin);
        return url.protocol === 'https:' && url.origin === origin;
    } catch { return false; }
}

// Normalize only at URL ingress. Never import trust from recent rooms.
function trustedSites(file) {
    let sites = new Set();
    try { sites = new Set(JSON.parse(fs.readFileSync(file,'utf8')).filter(canonical)); } catch { /* fail closed */ }
    return {
        has: origin => sites.has(origin),
        list: () => [...sites],
        set(origin, allow) {
            if (!canonical(origin)) throw Error('Invalid site');
            const next = new Set(sites);
            if (allow) next.add(origin); else next.delete(origin);
            const temp = file + '.' + randomUUID();
            fs.writeFileSync(temp,JSON.stringify([...next]),{ mode:0o600,flag:'wx' });
            fs.renameSync(temp,file);
            sites = next;
        }
    };
}

function roomName(target) {
    const path = new URL(target.href).pathname;
    const name = decodeURIComponent(path.slice(1)).normalize('NFKC');
    if (!/^[\p{L}\p{M}\p{N}_ -]{1,128}$/u.test(name) || name.trim() !== name) throw Error('Unsupported room');
    return name;
}

// Accept only literal XMPP names and common root-tenant concatenations.
// No evaluation, no URLs, no network destinations taken from config.js.
function hosts(text,host) {
    const names = {};
    for (const line of text.split('\n')) {
        const match = line.match(/^\s*(?:config\.hosts\.)?(domain|anonymousdomain|muc|focus)\s*[:=]\s*([^,;]+)/);
        if (!match) continue;
        const parts = match[2].trim().split(/\s*\+\s*/);
        if (!parts.every(s => /^(['"])[a-z0-9.-]*\1$/i.test(s) || s === 'subdomain' || s === 'config.hosts.domain')) continue;
        const value = parts.map(s => s === 'subdomain' ? '' : s === 'config.hosts.domain' ? names.domain : s.slice(1,-1)).join('');
        if (/^[a-z0-9][-a-z0-9.]{0,251}[a-z0-9]$/i.test(value)) names[match[1]] = value;
    }
    names.domain ||= host;
    names.muc ||= 'conference.' + names.domain;
    return names;
}

// This bridge returns the grant in the Location of its own HTTPS callback.
// Never accept a navigation, a page message or an arbitrary jwt-bearing URL.
function authorization(target) {
    const name = roomName(target);
    const start = new URL('/jitsi-openid/authenticate',target.origin);
    start.searchParams.set('state',JSON.stringify({room:name,nonce:randomUUID()}));
    start.searchParams.set('room',name);
    const callback = target.origin + '/jitsi-openid/callback';
    let state, phase = 'start', issuer, returnUrl;
    const one = (url,key) => url.searchParams.getAll(key).length === 1 && url.searchParams.get(key);
    function secure(value) {
        const u = new URL(value);
        if (u.protocol !== 'https:' || u.username || u.password || u.searchParams.has('jwt')) throw Error('Invalid navigation');
        return u;
    }
    return {
        start:start.href,
        begin(location) {
            const idp = secure(location);
            if (phase !== 'start' || one(idp,'redirect_uri') !== callback || !one(idp,'state')
                || !one(idp,'client_id') || one(idp,'response_type') !== 'code') throw Error('Invalid challenge');
            state = one(idp,'state');
            issuer = idp.origin;
            phase = 'login';
            return issuer;
        },
        allow(value) {
            const url = secure(value);
            if (phase === 'start') return url.href === start.href;
            if (phase !== 'login') return false;
            if (url.origin + url.pathname === callback) {
                if (one(url,'state') !== state) return false;
                if (one(url,'error') === 'access_denied' && !url.searchParams.has('code')) phase = 'denied';
                if (!one(url,'code') || url.searchParams.has('error')) return false;
                returnUrl = url.href;
                phase = 'callback';
                return true;
            }
            return url.origin === issuer && (issuer !== target.origin || url.pathname !== new URL(target.href).pathname);
        },
        finish(source,location) {
            const request = secure(source);
            if (phase !== 'callback' || request.href !== returnUrl) throw Error('Unexpected callback');
            phase = 'done';
            const url = new URL(location);
            const token = one(url,'jwt');
            if (url.protocol !== 'https:' || url.origin !== target.origin || url.username || url.password || decodeURIComponent(url.pathname) !== '/'+name
                || [...url.searchParams].length !== 1 || (url.hash && url.hash !== '#config.prejoinConfig.enabled=false')
                || !token || token.length > 16384 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) throw Error('Invalid grant');
            // Shape and routing checks only. The meeting server verifies the signature and role.
            const parse = part => JSON.parse(Buffer.from(part,'base64url').toString());
            const [header,claims] = token.split('.').slice(0,2).map(parse);
            if (header.alg !== 'HS256' || claims.iss !== 'jitsi' || claims.aud !== 'jitsi'
                || typeof claims.room !== 'string' || decodeURIComponent(claims.room) !== name
                || !Number.isSafeInteger(claims.exp)) throw Error('Invalid scope');
            if (claims.exp <= Date.now()/1000) throw Error('EXPIRED');
            return token;
        },
        get phase() { return phase; }
    };
}

module.exports = { trustedSites, roomName, authorization, hosts };
