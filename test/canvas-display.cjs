const assert = require('node:assert/strict');
const { BrowserWindow } = require('electron');
module.exports = function canvasDisplay(granted = () => {}, choose = () => 1, failure=()=>false) {
    // Reach the real display permission and picker callbacks but never open
    // an OS screen. Only the local isolated world gets this canvas fallback.
    class CaptureWindow extends BrowserWindow {
        async loadFile(file) {
            const page = this.webContents;
            const session = page.session;
            const handler = this.handler;
            session.setDisplayMediaRequestHandler((request, done) => handler(request, result => {
                assert.equal(result.video.id,'screen:0:0');
                assert.equal(result.audio,undefined);
                granted();
                try { done({}); } catch (err) { assert.match(err.message,/no video stream/); }
            }));
            await super.loadFile(file);
            const mode = failure();
            const surface = mode==='window'?'window':'monitor';
            await page.executeJavaScriptInIsolatedWorld(999, [{code:`
                const devices = navigator.mediaDevices;
                const request = devices.getDisplayMedia.bind(devices);
                devices.getDisplayMedia = async options => {
                    await request(options).catch(() => {});
                    if (${mode==='reader'}) throw new DOMException('private-test-marker','NotReadableError');
                    const canvas = document.createElement('canvas');
                    canvas.width = 960;
                    canvas.height = 540;
                    const ctx = canvas.getContext('2d');
                    let x=0;
                    setInterval(()=>{
                        ctx.fillStyle='#152030';
                        ctx.fillRect(0,0,960,540);
                        ctx.fillStyle='#77aaff';
                        ctx.fillRect((x+=8)%880,80,80,180);
                    },40);
                    const stream = canvas.captureStream(20);
                    const t = stream.getVideoTracks()[0];
                    const settings = t.getSettings.bind(t);
                    t.getSettings = () => ({ ...settings(),displaySurface:'${surface}' });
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
        desktopCapturer:{ getSources:async () => [{id:'screen:0:0',name:'虚拟屏幕'}] },
        dialog:{ showMessageBox:async () => ({ response:choose() }) }
    };
};
