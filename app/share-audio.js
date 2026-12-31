// Shared by the local form and the host. Never persist a source, room or permission.
const shareAudio = (() => {
    const presets = {
        auto:{ stereo:true },
        balanced:{ stereo:false, kbps:48 },
        hifi:{ stereo:true, kbps:160 }
    };
    const validRate = value => Number.isInteger(value) && value >= 24 && value <= 256;
    function preferences(value) {
        const preset = value?.preset;
        const custom = value?.custom;
        const valid = typeof custom?.stereo === 'boolean' && validRate(custom.kbps);
        return {
            preset:typeof preset === 'string' && (Object.hasOwn(presets,preset) || (preset === 'custom' && valid))
                ? preset : 'auto',
            custom:valid ? {stereo:custom.stereo,kbps:custom.kbps} : {stereo:true,kbps:128}
        };
    }
    function target(value) {
        const {preset,custom} = preferences(value);
        return {preset,...(preset === 'custom' ? custom : presets[preset])};
    }
    return { preferences, target, validRate };
})();
if (typeof module !== 'undefined') module.exports = shareAudio;
