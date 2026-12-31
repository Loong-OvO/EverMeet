const actions = ['mic','stop'];

function validate(map) {
    if (!map || actions.some(key => typeof map[key] !== 'string'
        || (map[key] !== '' && !/^Control\+(Shift|Alt)\+[A-Z]$/.test(map[key])))) throw Error('invalid shortcut');
    if (map.mic && map.mic === map.stop) throw Error('duplicate shortcut');
    return {mic:map.mic,stop:map.stop};
}

// Release only accelerators registered by this meeting. When the OS refuses
// one, offer it inside trusted app windows, never in the remote page or login.
function shortcuts(native, handlers) {
    const registered = new Set(), local = new Map();
    function release() {
        for (const key of registered) native.unregister(key);
        registered.clear();
        local.clear();
    }
    function apply(config) {
        const map = validate(config);
        release();
        for (const key of actions) {
            const accelerator = map[key];
            if (!accelerator) continue;
            let ok = false;
            try { ok = native.register(accelerator, handlers[key]); } catch { /* denied by window manager */ }
            if (ok) registered.add(accelerator);
            else local.set(accelerator, handlers[key]);
        }
        return { map, unavailable:[...local.keys()] };
    }
    function listen(wc) {
        wc.on('before-input-event', (event, input) => {
            if (input.type !== 'keyDown' || !input.control || input.meta || input.isComposing
                || input.alt === input.shift || input.isAutoRepeat || !/^Key[A-Z]$/.test(input.code)) return;
            const handler = local.get('Control+' + (input.shift ? 'Shift+' : 'Alt+') + input.code.slice(-1));
            if (!handler) return;
            event.preventDefault();
            handler();
        });
    }
    return { apply, release, listen };
}
module.exports = { shortcuts, validate };
