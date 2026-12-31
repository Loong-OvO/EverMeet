// Executed in the guest's page world, without any Electron or Node bindings.
function installProbe(profile = { tone:true, width:1280, height:720, fps:10 }) {
    let gain, active, audio;
    window.plusShare = (command, value) => {
        if (command === 'gain' && gain) gain.gain.setTargetAtTime(value, gain.context.currentTime, .025);
        if (command === 'stop') active?.getTracks().forEach(t => t.stop());
        return { capturing: active?.getVideoTracks()[0]?.readyState === 'live',
            sound: audio?.readyState === 'live', settings:active?.getVideoTracks()[0]?.getSettings() };
    };
    const devices = navigator.mediaDevices;
    if (!devices?.getDisplayMedia) return false;
    const capture = devices.getDisplayMedia.bind(devices);
    devices.getDisplayMedia = async options => {
        if (active?.active) throw Error('already sharing');
        const stream = active = await capture({ ...options, audio: false });
        const video = stream.getVideoTracks()[0];
        let context;
        try {
            if (video.applyConstraints) await video.applyConstraints({
                width:{ideal:profile.width,max:profile.width}, height:{ideal:profile.height,max:profile.height},
                frameRate:{ideal:profile.fps,max:profile.fps}
            });
            video.contentHint = profile.fps < 15 ? 'detail' : 'motion';
            if (!profile.tone) return stream;
            context = new AudioContext();
            const output = context.createMediaStreamDestination();
            const stereo = context.createChannelMerger(2);
            gain = context.createGain();
            stereo.connect(gain).connect(output);
            // Alternate quiet tones so that the receiving browser can identify each channel.
            [440, 880].forEach((frequency, index) => {
                const oscillator = context.createOscillator();
                oscillator.frequency.value = frequency;
                const gain = context.createGain();
                gain.gain.setValueCurveAtTime(index ? [0, 0, 0, .04, .04, 0] : [0, .04, .04, 0, 0, 0],
                    context.currentTime, 2);
                oscillator.connect(gain).connect(stereo, 0, index);
                oscillator.start();
                const pulse = setInterval(() => {
                    if (context.state === 'closed' || video.readyState === 'ended') {
                        clearInterval(pulse);
                        return;
                    }
                    gain.gain.setValueCurveAtTime(index ? [0, 0, 0, .04, .04, 0] : [0, .04, .04, 0, 0, 0],
                        context.currentTime, 2);
                }, 2500);
            });
            await context.resume();
            audio = output.stream.getAudioTracks()[0];
            stream.addTrack(audio);
            const timer = setInterval(() => {
                if (video.readyState === 'ended' || audio.readyState === 'ended') {
                    clearInterval(timer);
                    audio.stop();
                    context.close();
                }
            }, 200);
            return stream;
        } catch (error) {
            stream.getTracks().forEach(track => track.stop());
            context?.close();
            throw error;
        }
    };
    return true;
}
module.exports = installProbe;
