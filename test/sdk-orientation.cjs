const assert = require('node:assert/strict');

// Sample the actual composited SDK window, not the untransformed video buffer.
module.exports = async function verify({page,view,size,wait,shot}) {
    assert.ok(await page("getComputedStyle($('self').querySelector('video')).transform.startsWith('matrix(-1')"));
    for (const source of ['camera','desktop']) {
        await page("markVideo('"+source+"')");
        for (const [w,h] of [[1024,720],[400,490]]) {
            await size(w,h);
            await wait(async()=>{
                const box = await page(`(()=>{
                    const v = tiles.get('remote').querySelector('video');
                    if (!v.videoWidth) return;
                    const r = v.getBoundingClientRect();
                    const width = Math.min(r.width,r.height*v.videoWidth/v.videoHeight);
                    // Sample below the text, clear of both watch controls
                    // (always shown on touch screens) and the bottom bar.
                    return [r.x+r.width/2,r.y+r.height/2+width*.08,width];
                })()`);
                if (!box) return false;
                const image = await view().capturePage();
                const bitmap = image.toBitmap();
                const [x,y,width] = box;
                const index = direction=>4*(Math.floor(y)*image.getSize().width+Math.floor(x+direction*width/4));
                const left = index(-1), right = index(1);
                return bitmap[left+2]-bitmap[left]>80 && bitmap[right]-bitmap[right+2]>80;
            },source+' marker orientation');
            await shot('direction-'+source+'-'+w);
        }
    }
    console.log('ORIENTATION_CAMERA_DESKTOP_OK');
};
