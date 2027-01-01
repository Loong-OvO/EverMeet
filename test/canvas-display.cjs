const assert = require('node:assert/strict');
const { BrowserWindow } = require('electron');
module.exports = function canvasDisplay(granted = () => {}, choose = () => 1, failure=()=>false, portal=false, tagFrames=false) {
    // Reach the real display permission and picker callbacks but never open
    // an OS screen. Only the local isolated world gets this canvas fallback.
    const source = portal ? {id:'window:-1:0'} : {id:'screen:0:0',name:'虚拟屏幕'};
    let captures=0;
    class CaptureWindow extends BrowserWindow {
        async loadFile(file) {
            const page = this.webContents;
            const session = page.session;
            const handler = this.handler;
            session.setDisplayMediaRequestHandler((request, done) => handler(request, result => {
                assert.equal(result.video,source);
                assert.equal(result.audio,undefined);
                granted(this);
                try { done({}); } catch (err) { assert.match(err.message,/no video stream/); }
            }));
            await super.loadFile(file);
            const mode = failure();
            const tag=tagFrames ? ++captures : 0;
            const surface = mode==='window' || portal ? 'window':'monitor';
            await page.executeJavaScriptInIsolatedWorld(999, [{code:`
                const devices = navigator.mediaDevices;
                const request = devices.getDisplayMedia.bind(devices);
                devices.getDisplayMedia = async options => {
                    if (options.audio!==false || (Boolean(options.video.displaySurface)===${portal})) throw Error();
                    await request(options).catch(() => {});
                    if (${mode==='denied'}) throw new DOMException('private-test-marker','NotAllowedError');
                    if (${mode==='reader'}) throw new DOMException('private-test-marker','NotReadableError');
                    const canvas = document.createElement('canvas');
                    canvas.width = 960;
                    canvas.height = 540;
                    const ctx = canvas.getContext('2d');
                    let x=0;
                    setInterval(()=>{
                        ctx.fillStyle='#152030';
                        ctx.fillRect(0,0,960,540);
                        // Synthetic slide with motion and fine detail for viewer and zoom checks.
                        ctx.fillStyle='#ecf4ff';
                        ctx.font='bold 46px sans-serif';
                        ctx.fillText('Ocean palette',68,97);
                        // In the paired test each capture lights a different slot.
                        const tag=${tag};
                        if (tag) ctx.fillRect(700+tag*48,64,32,32);
                        ctx.font='24px monospace';
                        ['#3259BC','#5285EC','#55BCCD','#74DFBF','#FFD195'].forEach((color,i)=>{
                            const left=68+168*i;
                            ctx.fillStyle=color;
                            ctx.fillRect(left,160,148,215);
                            ctx.fillText(color,left,421);
                        });
                        ctx.fillStyle='#77aaff';
                        ctx.fillRect((x+=8)%880,488,80,14);
                    },40);
                    const stream = canvas.captureStream(20);
                    const t = stream.getVideoTracks()[0];
                    const settings = t.getSettings.bind(t);
                    if (${mode!=='missing'}) t.getSettings = () => ({ ...settings(),displaySurface:'${surface}' });
                    if (${mode==='extra'}) stream.addTrack(t.clone());
                    if (${mode==='ended'}) t.stop();
                    return stream;
                };
                void 0;
            `}]);
        }
        constructor(options) {
            super(options);
            const session = this.webContents.session;
            const set = session.setDisplayMediaRequestHandler.bind(session);
            session.setDisplayMediaRequestHandler = handler => {
                this.handler = handler;
                session.setDisplayMediaRequestHandler = set;
            };
        }
    }
    return {
        BrowserWindow:CaptureWindow,
        desktopCapturer:{ getSources:async ({types}) => {
            if (portal) assert.deepEqual(types,['screen','window']);
            if (failure()==='cancel') return [];
            if (failure()==='multiple') return [source,{id:'screen:0:0'}];
            return [source];
        } },
        dialog:{ showMessageBox:async () => ({ response:choose() }) }
    };
};
