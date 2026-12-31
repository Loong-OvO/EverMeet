// Executed in the guest's page world, without any Electron or Node bindings.
function installProbe(profile = { tone:false, width:1280, height:720, fps:10 }, shareSender) {
    const devices = navigator.mediaDevices;
    if (!devices?.getDisplayMedia || (profile.systemAudio && profile.tone)) return false;
    const capture = devices.getDisplayMedia.bind(devices);
    let active, audio, context, gain, timer, port, track, room, pending = false, received = false;
    let sample;
    const pulses = [];
    const live = item => item?.readyState === 'live';
    const video = () => active?.getVideoTracks()[0];
    const current = () => window.APP?.conference?._room
        || window.APP?.store?.getState()?.['features/base/conference']?.conference;

    const blocked = () => room.options?.config?.startSilent || room.getActivePeerConnection?.()?.audioTransferActive === false;
    function sharedTrack(value) {
        const store = window.APP?.store;
        const state = store?.getState()?.['features/screen-share'];
        if (!state || (value ? state.desktopAudioTrack : state.desktopAudioTrack !== track)) return;
        store.dispatch({ type:'SET_SCREENSHARE_TRACKS', desktopAudioTrack:value });
        store.dispatch({ type:'SET_SCREEN_AUDIO_SHARE_STATE', isSharingAudio:Boolean(value) });
    }
    function stop() {
        clearInterval(timer);
        pulses.splice(0).forEach(clearInterval);
        port?.postMessage('stop');
        port?.close();
        audio?.stop();
        active?.getTracks().forEach(t => t.stop());
        context?.close().catch(() => {});
        const old = track, owner = room;
        if (old) {
            try { sharedTrack(null); } catch { /* room already detached */ }
        }
        if (old) Promise.resolve().then(() => owner.removeTrack(old)).catch(() => {})
            .then(() => old.dispose()).catch(() => {});
        sample = undefined;
        context = gain = audio = active = room = track = port = undefined;
        received = false;
    }

    function output() {
        context = new AudioContext({sampleRate:48000});
        const destination = context.createMediaStreamDestination();
        const mono = profile.systemAudio && profile.audio?.stereo === false;
        if (mono) destination.channelCount = 1;
        gain = context.createGain();
        gain.connect(destination);
        audio = destination.stream.getAudioTracks()[0];
        audio.contentHint = 'music';
        audio.addEventListener('ended',stop,{once:true});
        timer = setInterval(() => {
            if (!live(audio) || (active && !live(video())) || (track && !pending
                && (current() !== room || !room.isJoined() || blocked() || room.getLocalAudioTrack() !== track || track.isMuted()))) stop();
        },150);
        return destination.stream;
    }

    // No mic, fake video or browser loopback. The guest publishes its one
    // independent audio track via lib-jitsi-meet, also in audio-only mode.
    async function system(id) {
        if (!profile.systemAudio || pending || context || (profile.video !== false && !live(video()))) throw Error();
        pending = true;
        try {
            room = current();
            if (!room?.isJoined() || room.getLocalAudioTrack() || blocked()) throw Error();
            const stream = output();
            await context.resume();
            [track] = window.JitsiMeetJS.createLocalTracksFromMediaStreams([{ stream, mediaType:'audio' }]);
            await room.addTrack(track);
            if (room !== current() || room.getLocalAudioTrack() !== track || track.isMuted() || !live(audio)) throw Error();
            sharedTrack(track);
            if (shareSender) {
                const raw = audio;
                sample = shareSender(() => audio === raw && current() === room
                    && room?.getLocalAudioTrack() === track && !blocked() ? room : null, raw, profile.audio || {});
                void sample();
            }
            let next = 0;
            function connect(event) {
                if (event.source !== window || event.origin !== location.origin
                    || event.data?.type !== 'plus-pcm' || event.data.id !== id || !event.ports.length) return;
                window.removeEventListener('message',connect);
                [port] = event.ports;
                port.onmessageerror = stop;
                port.onmessage = ({ data }) => {
                    if (!live(audio) || !(data instanceof Int16Array) || data.length !== 1920
                        || context.state !== 'running') return stop();
                    try {
                        const count = profile.audio?.stereo === false ? 1 : 2;
                        const samples = context.createBuffer(count,960,48000);
                        for (let channel=0;channel<count;channel++) {
                            const out = samples.getChannelData(channel);
                            for (let i=0;i<out.length;i++) {
                                out[i] = count === 1 ? (data[2*i]+data[2*i+1])/65536 : data[2*i+channel]/32768;
                            }
                        }
                        const source = context.createBufferSource();
                        source.buffer = samples;
                        source.connect(gain);
                        const now = context.currentTime;
                        if (next < now || !next) next = now + .06;
                        if (next-now > .3) return stop();
                        source.start(next);
                        next += samples.duration;
                        received = true;
                        port.postMessage('ok');
                    } catch { stop(); }
                };
            }
            window.addEventListener('message',connect);
            return true;
        } catch (error) {
            stop();
            throw error;
        } finally { pending = false; }
    }
    window.addEventListener('pagehide',stop);
    devices.addEventListener('devicechange', () => {
        if (profile.systemAudio && context) stop();
    });
    window.plusShare = (command, value) => {
        if (command === 'system') return system(value);
        if (command === 'report' && sample) {
            const read = sample;
            return read().then(output => ({ ...window.plusShare('state'), output:read === sample ? output : undefined }));
        }
        if (command === 'gain') {
            if (!gain || !Number.isFinite(value) || value < 0 || value > 2) throw Error();
            gain.gain.setTargetAtTime(value, gain.context.currentTime, .025);
        }
        if (command === 'stop') stop();
        const sound = live(audio) && (profile.tone || received);
        return { volume:gain?.gain.value, capturing:live(video()) || sound, video:live(video()), sound,
            systemAudio:received && sound, settings:video()?.getSettings() };
    };

    devices.getDisplayMedia = async options => {
        if (profile.video === false || pending || active?.active) throw Error('screen unavailable');
        if (active) stop();
        pending = true;
        try {
            active = await capture({ ...options, audio:false, systemAudio:'exclude', surfaceSwitching:'exclude' });
            const screen = video();
            if (!live(screen) || active.getTracks().length !== 1) throw Error('unexpected source');
            screen.addEventListener('ended',stop,{once:true});
            // The isolated owner applies presets to the real device. The legacy
            // direct path still needs the original local constraints wrapper.
            if (!(window.MediaStreamTrackGenerator && screen instanceof MediaStreamTrackGenerator)) {
                const apply = screen.applyConstraints.bind(screen);
                screen.applyConstraints = async (constraints = {}) => apply({
                    ...constraints, width:{ideal:profile.width,max:profile.width},
                    height:{ideal:profile.height,max:profile.height},frameRate:{ideal:profile.fps,max:profile.fps}
                });
                await screen.applyConstraints();
            }
            screen.contentHint = profile.hint || (profile.fps < 15 ? 'detail' : 'motion');
            if (profile.tone !== true) return active;
            output();
            const stereo = context.createChannelMerger(2);
            stereo.connect(gain);
            // Diagnostics are explicit and mutually exclusive with system audio.
            [440, 880].forEach((frequency,index) => {
                const oscillator = context.createOscillator();
                oscillator.frequency.value = frequency;
                const level = context.createGain();
                const pulse = () => level.gain.setValueCurveAtTime(
                    index ? [0,0,0,.04,.04,0] : [0,.04,.04,0,0,0], context.currentTime, 2);
                pulse();
                oscillator.connect(level).connect(stereo,0,index);
                oscillator.start();
                pulses.push(setInterval(pulse,2500));
            });
            await context.resume();
            if (!live(screen)) throw Error('capture ended');
            active.addTrack(audio);
            return active;
        } catch (error) {
            stop();
            throw error;
        } finally { pending = false; }
    };
    return true;
}
module.exports = installProbe;
module.exports.source = profile => '(' + installProbe.toString() + ')(' + JSON.stringify(profile)
    + ',' + require('./capture/sender.cjs').toString() + ')';
