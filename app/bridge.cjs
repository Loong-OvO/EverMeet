// Runs inside the unprivileged conference page. No Electron bindings.
function attach(preferred = {}) {
    const devices = navigator.mediaDevices;
    if (preferred.audioinput || preferred.videoinput) {
        const acquire = devices.getUserMedia.bind(devices);
        devices.getUserMedia = async constraints => {
            const first = await acquire(constraints);
            const available = await devices.enumerateDevices().catch(() => []);
            const next = { ...constraints };
            let change = false;
            for (const track of first.getTracks()) {
                const kind = track.kind + "input";
                const match = available.find(d => d.kind === kind && d.label && d.label === preferred[kind]);
                if (match && match.deviceId !== track.getSettings().deviceId) {
                    next[track.kind] = { ...constraints[track.kind], deviceId: { exact:match.deviceId } };
                    change = true;
                }
            }
            if (!change) return first;
            first.getTracks().forEach(t => t.stop());
            return acquire(next);
        };
    }
    const current = () => window.APP?.conference?._room;
    let sink, applied;
    const list = async () => (await devices.enumerateDevices()).map(d => ({
        kind: d.kind, id: d.deviceId, label: d.label
    }));
    window.plusCall = async (command, data) => {
        const { conference: client, store } = window.APP || {};
        const room = current();
        if (command === 'state') {
            if (!room?.isJoined()) return { joined: false };
            if (applied !== room) {
                applied = room;
                if (data?.audiooutput) sink = (await list()).find(d => d.kind === 'audiooutput' && d.label === data.audiooutput)?.id;
            }
            if (sink) {
                for (const el of document.querySelectorAll('audio')) {
                    if (el.sinkId !== sink) el.setSinkId(sink).catch(() => { sink = undefined; });
                }
            }
            return {
                joined: true, id: room.myUserId(),
                mic: !client.isLocalAudioMuted(), camera: !client.isLocalVideoMuted(),
                members: room.getParticipants().map(p => ({ id: p.getId(), name: p.getDisplayName() || '未命名' }))
            };
        }
        if (!room?.isJoined()) throw Error();
        switch (command) {
        case 'mic': return void client.toggleAudioMuted();
        case 'camera': return void client.toggleVideoMuted();
        case 'people':
            return void store.dispatch({ type: store.getState()['features/participants-pane'].isOpen
                ? 'PARTICIPANTS_PANE_CLOSE' : 'PARTICIPANTS_PANE_OPEN' });
        case 'chat': return void store.dispatch({ type: store.getState()['features/chat'].isOpen ? 'CLOSE_CHAT' : 'OPEN_CHAT' });
        case 'hangup': return void client.hangup(false);
        case 'devices': return list();
        case 'device': {
            const found = (await list()).find(d => d.kind === data.kind && d.id === data.id);
            if (!found) throw Error();
            if (found.kind === 'audioinput') await client.onAudioDeviceChanged(found.id);
            if (found.kind === 'videoinput') await client.onVideoDeviceChanged(found.id);
            if (found.kind === 'audiooutput') {
                await Promise.all(Array.from(document.querySelectorAll('audio'), el => el.setSinkId(found.id)));
                sink = found.id;
            }
            break;
        }
        default: throw Error();
        }
    };
}
module.exports = attach;
