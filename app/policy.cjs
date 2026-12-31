function room(raw, name) {
    if (typeof raw !== 'string' || typeof name !== 'string' || !name.trim()
        || name.length > 48 || /[\x00-\x1f\\?#]/.test(raw + name)) throw Error('invalid input');
    if (!/^https:\/\/[^/\s@]+\//i.test(raw.trim()) || raw.length > 2048) throw Error('invalid URL');
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password
        || !url.pathname.split('/').at(-1) || /[%/\\?#\x00-\x1f]/.test(decodeURIComponent(url.pathname.split('/').at(-1)))) {
        throw Error('invalid meeting link');
    }
    return { href: url.href, origin: url.origin, name: name.trim() };
}

function address(meeting, guest) {
    const params = {
        'userInfo.displayName': meeting.name + (guest ? ' · 共享' : ''),
        'config.startWithVideoMuted': true,
        'config.startWithAudioMuted': true,
        ...(guest && {
            'config.startSilent': true,
            'config.disableInitialGUM': true,
            'config.audioQuality': { stereo: true }
        })
    };
    return meeting.href + '#' + Object.entries(params)
        .map(([key, value]) => key + '=' + encodeURIComponent(JSON.stringify(value))).join('&');
}

function sameOrigin(url, origin) {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'https:' && parsed.origin === origin;
    } catch {
        return false;
    }
}

function canCapture(guest, permission, details) {
    return !guest && permission === 'media' && details.isMainFrame === true
        && Array.isArray(details.mediaTypes) && details.mediaTypes.length > 0
        && details.mediaTypes.every(type => type === 'audio' || type === 'video');
}

module.exports = { room, address, sameOrigin, canCapture };
