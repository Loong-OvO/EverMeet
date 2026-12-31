// One preset table for the trusted form and the host validator.
const sharePresets = {
    document: [2560,1440,8,'detail'], balanced:[1920,1080,20,'motion'],
    cinema:[1920,1080,24,'motion'], game:[1280,720,60,'motion']
};
if (typeof module !== 'undefined') module.exports = sharePresets;
