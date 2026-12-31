// Executed in the guest's page world, without any Electron or Node bindings.
function installProbe() {
    const devices = navigator.mediaDevices;
    if (!devices?.getDisplayMedia) return false;
    const capture = devices.getDisplayMedia.bind(devices);
    devices.getDisplayMedia = async options => {
        const stream = await capture({ ...options, audio: false });
        const video = stream.getVideoTracks()[0];
        let context;
        try {
            context = new AudioContext();
            const output = context.createMediaStreamDestination();
            const stereo = context.createChannelMerger(2);
            stereo.connect(output);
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
            const audio = output.stream.getAudioTracks()[0];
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
