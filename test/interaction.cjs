const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { once } = require('node:events');
const { nativeImage, dialog, BrowserWindow } = require('electron');
const fixture = require('./ui-fixture.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve,ms));

// BrowserWindow.capturePage omits the separate native WebContentsView on
// Linux. Capture only the two app surfaces, at their actual layout bounds.
async function captureApp(win, remote) {
    const image = await win.capturePage();
    assert.ok(!image.isEmpty());
    const view = win.contentView.children.find(v => v.webContents === remote);
    if (!view?.getVisible()) return image;
    const bounds = view.getBounds();
    const child = await remote.capturePage();
    assert.ok(!child.isEmpty());
    const size = image.getSize();
    assert.deepEqual(child.getSize(), { width:bounds.width, height:bounds.height });
    assert.equal(bounds.y + bounds.height, size.height - 42);
    const buffer = image.toBitmap(), pixels = child.toBitmap();
    assert.equal(buffer.length, size.width * size.height * 4);
    const stride = bounds.width * 4;
    for (let row = 0; row < bounds.height; row++) {
        const offset = ((row + bounds.y) * size.width + bounds.x) * 4;
        pixels.copy(buffer, offset, row * stride, (row + 1) * stride);
    }
    return nativeImage.createFromBitmap(buffer, size);
}

module.exports = async (win, source, readGuest) => {
    const directory = path.resolve(process.env.JITSI_PLUS_UI_SHOTS || path.join(__dirname,'../out/ui'));
    await fs.mkdir(directory,{recursive:true});
    const wc = win.webContents;
    const errors = [];
    wc.on('console-message', e => { if (e.level === 'error') errors.push(e.message.slice(0,100)); });
    const js = script => wc.executeJavaScript(script,true);
    const wait = async expression => {
        for (let i=0; i<50; i++) {
            if (await js(expression)) return;
            await delay(100);
        }
        throw Error('timeout ' + expression + ' ' + errors.join(' '));
    };
    const click = async (id, fraction = .5) => {
        wc.focus();
        const selector = id.startsWith('#') ? id : '#' + id;
        const [x,y] = await js(`(async () => {
            const el = document.querySelector(${JSON.stringify(selector)});
            if (!el || el.disabled || !el.getClientRects().length) return [-1,-1];
            el.scrollIntoView({block:'nearest'});
            await new Promise(r => requestAnimationFrame(r));
            const r = el.getBoundingClientRect();
            const x = Math.floor(r.x+r.width*${fraction}), y = Math.floor(r.y+r.height/2);
            return el.contains(document.elementFromPoint(x,y)) ? [x,y] : [-1,-1];
        })()`);
        assert.ok(x >= 0 && y >= 0, 'inaccessible ' + id);
        for (const type of ['mouseMove','mouseDown','mouseUp']) wc.sendInputEvent({type,x,y,button:'left',clickCount:1});
        await delay(230);
    };
    const key = async keyCode => {
        wc.focus();
        for (const type of ['keyDown','keyUp']) wc.sendInputEvent({ type, keyCode });
        await delay(230);
    };
    const resize = async (w,h) => {
        win.setContentSize(w,h);
        await delay(420);
        assert.deepEqual(await js('[innerWidth,innerHeight]'), [w,h]);
    };
    const capture = async name => {
        await delay(350);
        assert.ok(await js('document.documentElement.scrollWidth <= innerWidth'), name + ' horizontal overflow');
        assert.ok(await js('Array.from(document.images).every(i => i.complete && i.naturalWidth > 0)'), 'icon load');
        assert.doesNotMatch(await js('document.body.innerText'), /[·•・⋅∙●]/, name);
        assert.ok(await js(`[...document.querySelectorAll('.tag')].filter(el => el.offsetWidth)
            .every(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)`), name + ' tag overflow');
        const image = await captureApp(win, source());
        await fs.writeFile(path.join(directory,name+'.png'),image.toPNG());
        console.log(name, image.getSize());
    };
    const type = async (id,text) => { await click(id); await wc.insertText(text); };
    await js('localStorage.clear()');
    wc.reload();
    await once(wc,'did-finish-load');
    await capture('01-home');
    await click('privacy');
    await wait("document.querySelector('#privacyInfo').open");
    await capture('01-privacy');
    await key('Escape');
    assert.equal(await js('document.activeElement.id'), 'privacy');
    await type('url','https://meet.invalid/Study?extra');
    await click('joinNow');
    assert.equal(source(), undefined);
    assert.equal(await js("document.querySelector('#url').ariaInvalid"), 'true');
    await js("document.getElementById('url').select()");
    await wc.insertText('https://meet.invalid/Study');
    await type('name','小禾');
    assert.equal(await js("document.querySelector('#origin').innerText"), '即将访问 https://meet.invalid');
    await capture('01-ready');
    await resize(400,490);
    await capture('01-home-narrow');
    await click('prepare');
    await capture('02-devices-narrow');
    await resize(1060,835);
    await js(`window.originalGum=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia=async()=>new Promise(resolve=>{window.grant=resolve});void 0`);
    await click('camTest');
    await click('back');
    await js(`window.lateTrack=document.createElement("canvas").captureStream().getVideoTracks()[0];
        window.grant(new MediaStream([window.lateTrack]))`);
    await wait("window.lateTrack.readyState==='ended'");
    await click('prepare');
    await js("navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('','NotAllowedError')};void 0");
    await click('micTest');
    await wait("document.querySelector('#check').innerText.includes('拒绝')");
    await capture('02-denied');
    await click('#isolation summary');
    await js("document.getElementById('isolation').scrollIntoView()");
    await capture('02-isolation');
    await click('#isolation summary');
    await js("navigator.mediaDevices.getUserMedia=window.originalGum;window.scrollTo(0,0);void 0");
    await click('micTest');
    await click('camTest');
    await wait("!!document.querySelector('video').srcObject && document.querySelector('#micTest').ariaPressed==='true'");
    await js("window.previewTrack=document.getElementById('preview').srcObject.getVideoTracks()[0];void 0");
    assert.equal(await js('window.previewTrack.getSettings().deviceId.length>0'), true);
    await capture('02-devices');
    await click('listen');
    await click('remember');
    await click('joinNow');
    await wait("document.body.classList.contains('active')");
    assert.equal(await js('window.previewTrack.readyState'), 'ended');
    const remote = source();
    const page = script => remote.executeJavaScript(script,true);
    assert.equal(await page('typeof window.meeting'), 'undefined');
    await checkPermissions(remote, page);
    await click('help');
    await capture('03-waiting-fixture');
    await click('continue');
    await page('window.enter()');
    await wait("!document.querySelector('#mic').disabled");
    await capture('04-stage-fixture');
    const primaryCapture = () => page("navigator.mediaDevices.getDisplayMedia({video:true}).then(s=>{window.primaryVideo=s.getVideoTracks()[0]})");
    await primaryCapture();
    await wait("!document.getElementById('stopPrimary').hidden");
    await capture('04-primary-screen');
    await click('stopPrimary');
    await wait("document.getElementById('stopPrimary').hidden");
    assert.equal(await page('primaryVideo.readyState'), 'ended');
    await js('document.activeElement.blur()');
    wc.sendInputEvent({type:'mouseMove', x:20, y:815});
    await wait("document.querySelector('#call').classList.contains('quiet')");
    await capture('04-toolbar-idle');
    wc.sendInputEvent({type:'mouseMove', x:20, y:20});
    await wait("!document.querySelector('#call').classList.contains('quiet')");
    await delay(350);
    await click('tools');
    await click('mic');
    await click('camera');
    await wait("document.querySelector('#mic').ariaPressed==='true' && document.querySelector('#camera').ariaPressed==='true'");
    await capture('04-menu-fixture');
    await click('chat');
    assert.equal(await page('window.lastAction'), 'OPEN_CHAT');
    await capture('04-chat-fixture');
    await click('tools');
    await click('people');
    assert.equal(await page('window.lastAction'), 'PARTICIPANTS_PANE_OPEN');
    await capture('04-members-fixture');
    await key('P');
    assert.equal(await page('window.lastAction'), 'PARTICIPANTS_PANE_CLOSE');
    await click('tools');
    await click('settings');
    await wait("document.querySelectorAll('#devices select').length===3");
    await js("document.querySelector('#devices select').focus()");
    await key('End');
    assert.equal(await page('window.selectedInput'), 'input');
    await key('Tab');
    await key('End');
    assert.equal(await page('window.selectedCamera'), 'camera');
    await capture('04-settings-fixture');
    await key('Escape');
    await wait("!document.getElementById('more').hidden");
    await click('keyHelp');
    await capture('04-keys-fixture');
    await click('close');
    await key('M');
    await wait("document.querySelector('#mic').ariaPressed==='false'");
    await key('M');
    await wait("document.querySelector('#mic').ariaPressed==='true'");
    await click('mixer');
    await wait("document.querySelectorAll('#mix article').length===2");
    await capture('04-mix');
    assert.equal(await js("document.querySelector('#mix .tag').title"),'参会编号 ep-alpha');
    await click('duck');
    await click('#preferences summary');
    await click('voiceDefault',.7);
    await click('shareDefault',.35);
    await click('attenuation',.45);
    await delay(1050);
    const prefs = await js('JSON.parse(localStorage.playback)');
    assert.deepEqual(Object.keys(prefs).sort(),['attenuation','duck','shareDefault','voiceDefault']);
    assert.equal(await page("outputs['screen-1'].volume"),prefs.shareDefault/100);
    assert.equal(await page("outputs['ep-alpha'].volume"),prefs.voiceDefault/100);
    await capture('12-playback');
    await resize(400,490);
    await js("document.getElementById('preferences').scrollIntoView({block:'start'})");
    await capture('12-playback-narrow');
    await click('resetLevels');
    await delay(950);
    assert.equal(await js("localStorage.getItem('playback')"),null);
    assert.equal(await page("outputs['screen-1'].volume"),1);
    await click('#preferences summary');
    await js("document.getElementById('panes').scrollTop=0");
    console.log('PLAYBACK_PREFS_OK');
    await resize(400,490);
    await capture('04-mix-narrow');
    await resize(1060,835);
    await key('D');
    await capture('05-share-fixture');
    const checked = () => js("document.getElementById('independent').checked");
    assert.equal(await checked(),true);
    await click('independent');
    assert.ok(!readGuest() && !await checked());
    assert.ok(await js("document.querySelector('#source').disabled && document.querySelector('#diagnostic').hidden"));
    await capture('share-ordinary');
    await click('#advanced summary');
    assert.equal(await js("document.querySelector('#quality').value"),'balanced');
    await js("document.getElementById('quality').focus()");
    await key('Home');
    const targets = () => js("['quality','width','height','fps','hint','kbps'].map(id=>document.getElementById(id).value)");
    assert.deepEqual(await targets(),['document','2560','1440','8','detail','']);
    await js("document.getElementById('fps').select()");
    await wc.insertText('9');
    await type('kbps','1200');
    await click('#advanced summary');
    await click('#advanced summary');
    assert.deepEqual(await targets(),['custom','2560','1440','9','detail','1200']);
    assert.ok(!readGuest() && !await checked());
    await capture('share-custom');
    await resize(400,490);
    await capture('share-custom-narrow');
    await js("document.getElementById('panes').scrollTop=1000");
    await capture('share-choice-narrow');
    await resize(1060,835);
    await page('window.beforeMic = APP.conference._room.getLocalAudioTrack().getTrack();void 0');
    module.exports.choice = 0;
    await click('launch');
    await delay(1200);
    assert.equal(await page('window.pickError'),'NotAllowedError');
    assert.ok(!readGuest() && !await checked() && !await page('!!window.testStream'));
    module.exports.choice = 1;
    await click('launch');
    await wait("!document.getElementById('stopPrimary').hidden && !document.getElementById('guest').hidden");
    assert.ok(!readGuest() && !await checked());
    assert.deepEqual(await page(`(() => {
        const t = testStream.getVideoTracks()[0], c = t.getConstraints();
        return [testStream.getTracks().length, c.width.max,c.height.max,c.frameRate.max,t.contentHint,t.plusTarget.kbps,
            beforeMic === APP.conference._room.getLocalAudioTrack().getTrack()];
    })()`),[1,2560,1440,9,'detail',1200,true]);
    await js("meeting.share({independent:true})");
    await delay(300);
    assert.ok(!readGuest());
    await capture('share-ordinary-live');
    await click('reselect');
    assert.equal(await checked(),false);
    await js("document.getElementById('quality').focus()");
    await key('Home');
    await key('Down');
    assert.deepEqual(await targets(),['balanced','1920','1080','20','motion','']);
    await click('launch');
    await delay(1700);
    assert.equal(await checked(),false);
    assert.deepEqual(await page("primaryHistory.map(s=>s.getVideoTracks()[0].readyState)"),['ended','live']);
    await click('stopPrimary');
    await wait("document.getElementById('stopPrimary').hidden && document.getElementById('independent').checked");
    assert.deepEqual(await page("primaryHistory.map(s=>s.getVideoTracks()[0].readyState)"),['ended','ended']);
    assert.ok(!readGuest());
    assert.doesNotMatch(await js('JSON.stringify(localStorage)'), /independent|kbps/);
    console.log('REGULAR_SHARE_OK');
    const originalSend = wc.send;
    wc.send = function (channel, ...args) {
        if (channel === 'media') args[0].systemAudioCapability = require('../app/capture/audio.cjs').capability('linux','',()=>false);
        return originalSend.call(wc,channel,...args);
    };
    try {
        await wait("document.querySelector('#source option[value=audio]').disabled && document.querySelector('#source option[value=both]').disabled");
        await capture('05-audio-unavailable');
    } finally { wc.send = originalSend; }
    await wait("!document.querySelector('#source option[value=audio]').disabled");
    await js("document.getElementById('source').focus()");
    await key('Down');
    await wait("document.getElementById('preset').hidden && document.getElementById('diagnostic').hidden");
    await capture('05-audio-only');
    await key('Down');
    await wait("!document.getElementById('preset').hidden && document.getElementById('diagnostic').hidden");
    await capture('05-combined');
    await key('Home');
    await resize(850,600);
    assert.equal(win.contentView.children[0].getBounds().width, 490);
    await resize(849,600);
    assert.equal(win.contentView.children[0].getVisible(), false);
    await js("document.getElementById('quality').focus()");
    await key('Home');
    for (const value of ['document','balanced','cinema','game']) {
        assert.equal(await js("document.getElementById('quality').value"), value);
        await key('Down');
    }
    await key('End');
    await wait("document.getElementById('advanced').open");
    await resize(475,670);
    await capture('05-share-narrow');
    await js("document.getElementById('fps').select()");
    await wc.insertText('80');
    await click('launch');
    assert.ok(!readGuest());
    await js("document.getElementById('fps').select()");
    await wc.insertText('15');
    await resize(1280,800);
    await click('#diagnostic summary');
    await click('tone');
    await click('launch');
    await wait("!document.querySelector('#stop').hidden");
    const guest = readGuest();
    assert.equal(guest.isAudioMuted(),true);
    assert.equal(await page("navigator.mediaDevices.getDisplayMedia({video:true}).then(()=>true,()=>false)"),false);
    assert.doesNotMatch(guest.getURL(), /startSilent/);
    for (const kind of ['audio','video']) {
        assert.ok(await guest.executeJavaScript('navigator.mediaDevices.getUserMedia({' + kind + ':true}).then(()=>false,()=>true)'));
    }
    assert.notEqual(guest.session,remote.session);
    for (const content of [remote,guest]) await content.executeJavaScript('window.present=true');
    await wait("document.querySelector('#guestState').textContent.includes('正在确认')");
    const owner = await page('window.link');
    const link = await guest.executeJavaScript('window.link');
    assert.match(link,/^1:guest:local:/);
    assert.match(owner,/^1:owner:guest:/);
    await page('window.partner='+JSON.stringify(link));
    await guest.executeJavaScript('window.partner='+JSON.stringify(owner));
    await wait("document.querySelector('#guestState').textContent.includes('已确认')");
    await capture('05-binding-fixture');
    await click('reselect');
    await capture('05-reselect');
    await click('reselect');
    // The local picker passes through the same transfer path using a synthetic screen.
    assert.equal(await guest.executeJavaScript('typeof window.plusShare'), 'function');
    await guest.executeJavaScript("navigator.mediaDevices.getDisplayMedia({video:true}).then(s=>{ window.testStream=s; })", true);
    await wait("!document.getElementById('shareGain').disabled");
    assert.match(await js("document.getElementById('screenState').innerText"), /发送状态未知|仅本机采集/);
    assert.deepEqual(await guest.executeJavaScript(`(() => {
        const t=testStream.getVideoTracks()[0];
        return [t.getConstraints().frameRate.max,t.contentHint,t.plusTarget.width,t.plusTarget.height];
    })()`),[15,'motion',1280,720]);
    await capture('05-sharing-canvas');
    await resize(400,490);
    await capture('05-active-narrow');
    await resize(1280,800);
    const guestState = await guest.executeJavaScript("window.plusCall('state')");
    {
        assert.equal(guestState.bindingConfirmed, true);
        assert.equal(guestState.shareGainAvailable, true);
        // The fixture has an active local track but no negotiated peer.
        assert.notEqual(guestState.screenSender, true);
        assert.notEqual(guestState.shareAudioSender, true);
        await guest.executeJavaScript("window.plusCall('shareGain', .5)", true);
        await delay(300);
        const volume = await guest.executeJavaScript("window.plusCall('state').then(s => s.guestGain)");
        assert.ok(Math.abs(volume - .5) < .01);
        console.log('GUEST_GAIN_OK');
    }
    await click('mixer');
    await wait("document.querySelectorAll('#mix article').length===2");
    assert.equal(await js("document.querySelectorAll('#mix input').length"), 3);
    await click('gain', .65);
    await click('shareGain', .35);
    await click('duck');
    await click('#mix .volume:has([data-source="screen-1"]) button');
    await delay(1150);
    assert.equal(await page("window.outputs['screen-1'].volume"), 0);
    assert.equal(await page("window.outputs['ep-alpha'].volume"), 1);
    assert.equal(await page("window.outputs['ep-beta'].volume"), 1);
    await capture('06-mix-fixture');
    assert.ok(await page("window.plusCall('state').then(s => s.micGain > 1)"));
    assert.ok(await guest.executeJavaScript("window.plusShare('state').volume < 1"));
    await click('#mix .volume:has([data-source="screen-1"]) button');
    await delay(1050);
    assert.ok(await page("window.outputs['screen-1'].volume > 0"));

    // Simulate partial capabilities on the correct side of the bridge. Real senders
    // and independent receiver energy are exercised by media-rtc and capture-flow.
    await guest.executeJavaScript(`(() => {
        const call = window.plusCall;
        window.simulated = { screenSender:false, shareAudioSender:false, shareGainAvailable:false };
        window.plusCall = async (...args) => {
            const result = await call(...args);
            if (args[0] === 'state') Object.assign(result,window.simulated);
            return result;
        };
    })()`);
    await page(`(() => {
        const call = window.plusCall;
        window.plusCall = async (...args) => {
            const result = await call(...args);
            if (args[0] !== 'state' || !result.joined) return result;
            const { level, ...capabilities } = window.fixtureState;
            result.members.find(m => m.id === 'ep-alpha').receive = level;
            return { ...result, ...capabilities };
        };
        window.restoreFixture = () => { window.plusCall = call; };
        window.fixtureState = { level:.42, micGainAvailable:false };
    })()`);
    await wait("document.getElementById('gain').disabled && document.getElementById('shareGain').disabled");
    assert.equal(await js("document.querySelector('#mix input').value"), '42');
    assert.match(await js("document.getElementById('gainHint').innerText"), /音效/);
    assert.match(await js("document.getElementById('shareHint').innerText"), /暂不支持/);
    await capture('06-gain-blocked-fixture');
    await click('share');
    await wait("document.getElementById('screenState').innerText.includes('仅本机采集')");
    assert.match(await js("document.getElementById('audioState').innerText"), /未发送/);
    await capture('05-capture-only-fixture');
    await guest.executeJavaScript("window.simulated = { screenSender:true, shareAudioSender:true, shareGainAvailable:true };void 0");
    await page(`window.fixtureState = { level:0, micGainAvailable:true,
        stats:[{ id:'screen-1', type:'desktop', width:800, height:450, fps:10 }] }; void 0`);
    await wait("document.getElementById('screenState').innerText.includes('已启用发送')");
    assert.match(await js("document.getElementById('audioState').innerText"), /已启用发送/);
    assert.equal(await js("document.querySelector('#mix input').value"), '0');
    assert.equal(await js("document.getElementById('shareGain').disabled"), false);
    await capture('05-senders-fixture');
    await click('tools');
    await click('metrics');
    assert.match(await js("document.getElementById('stats').innerText"), /小满[\s\S]*同名 1[\s\S]*屏幕[\s\S]*800 × 450[\s\S]*累计丢包\s*—/);
    await capture('06-stats-fixture');
    await page('window.restoreFixture()');
    await guest.executeJavaScript('window.simulated = {};void 0');
    await page('window.startStats()');
    await wait("document.getElementById('stats').innerText.includes('kbps')");
    await capture('14-rtc');
    await resize(400,490);
    await capture('14-rtc-narrow');
    await page('window.stopStats()');
    await wait("document.getElementById('stats').innerText.includes('等待接收数据')");
    await resize(1280,800);
    console.log('LIVE_STATS_UI_OK');
    await click('mixer');
    await click('#mix article > button');
    assert.equal(await page("document.querySelector('dialog video').srcObject.getVideoTracks()[0].readyState"), 'live');
    await capture('06-zoom-fixture');
    await page("document.querySelector('dialog').close()");
    await page("window.departed='screen-1'");
    await wait("document.querySelectorAll('#mix input').length===2");
    await click('#mix article > button');
    assert.ok(await page("!!document.querySelector('dialog[open]')"));
    await page("document.querySelector('dialog').close()");
    await page("window.partner=''");
    await wait("document.querySelector('#stop').hidden");
    assert.ok(guest.isDestroyed());
    await page('window.present=false');
    await wait("document.querySelectorAll('#mix article').length===2");
    await resize(400,490);
    await capture('06-mix-narrow');
    await key('Escape');
    await wait("document.getElementById('drawer').hidden");
    await capture('06-stage-narrow');
    wc.debugger.attach();
    try {
        await wc.debugger.sendCommand('Emulation.setEmulatedMedia', { features:[{ name:'prefers-reduced-motion', value:'reduce' }] });
        await click('tools');
        assert.equal(await js("getComputedStyle(document.querySelector('#drawer')).animationName"), 'none');
        await key('Escape');
    } finally { wc.debugger.detach(); }
    await primaryCapture();
    await wait("!document.getElementById('stopPrimary').hidden");
    await page("window.ready=false");
    await wait("document.querySelector('#mic').disabled");
    assert.equal(await page('primaryVideo.readyState'), 'ended');
    await capture('07-disconnected-fixture');
    await click('retry');
    await wait("!document.getElementById('help').hidden");
    assert.ok(remote.isDestroyed());
    await source().executeJavaScript('window.enter()');
    await wait("!document.querySelector('#mic').disabled");
    await resize(1060,835);
    assert.equal(await js("document.getElementById('duck').checked"),true);
    await click('leave');
    await capture('08-leave-fixture');
    await click('cancel');
    assert.ok(!source().isDestroyed());
    await click('leave');
    await click('confirm');
    await wait("!document.body.classList.contains('active')");
    await wait("document.querySelector('#recent button') !== null");
    await capture('08-recent');
    await click('clear');
    assert.equal(await js('localStorage.rooms || ""'),'');
    // Reload the local control surface with a live primary screen. A second share is refused.
    await click('joinNow');
    await wait("document.body.classList.contains('active')");
    const reopened = source();
    await reopened.executeJavaScript('window.enter()');
    await wait("!document.getElementById('share').disabled");
    await reopened.executeJavaScript("navigator.mediaDevices.getDisplayMedia({video:true}).then(s=>{window.current=s})",true);
    await wait("!document.getElementById('stopPrimary').hidden");
    await click('share');
    assert.ok(await js("document.getElementById('launch').hidden"));
    await js("meeting.share({independent:true})");
    await delay(300);
    assert.ok(!readGuest());
    const reload = once(wc,'did-finish-load');
    wc.reload();
    await reload;
    await delay(500);
    assert.ok(reopened.isDestroyed() && win.contentView.children.length === 0);
    assert.equal(BrowserWindow.getAllWindows().length,1);
    console.log('CONTROL_RELOAD_RELEASE_OK');
    assert.deepEqual(errors, []);
    console.log('INTERACTION_OK');
};

// Use fake media and local protocol responses. Exercise the app's native
// permission handlers, including a separate HTTPS login popup with no devices.
async function checkPermissions(remote, page) {
    const original = dialog.showMessageBoxSync;
    const requests = [];
    let approve = false, popup;
    dialog.showMessageBoxSync = (_win, options) => {
        requests.push(options);
        return approve ? 1 : 0;
    };
    try {
        const media = `navigator.mediaDevices.getUserMedia({audio:true,video:true}).then(s=>{
            const kinds = s.getTracks().map(t => t.kind).sort().join(',');
            s.getTracks().forEach(t => t.stop());
            return kinds;
        },()=> 'denied')`;
        assert.equal(await page(media), 'denied');
        assert.equal(requests.length,1);
        assert.equal(requests[0].defaultId,0);
        assert.ok(requests[0].message.includes('麦克风') && requests[0].message.includes('摄像头'));
        approve = true;
        assert.equal(await page(media), 'audio,video');
        assert.equal(requests.length,2);
        const login = "Boolean(window.open('https://signin.invalid/start?token=omitted'))";
        approve = false;
        assert.equal(await page(login),false);
        const prompt = requests.at(-1);
        assert.equal(prompt.defaultId,0);
        assert.ok(prompt.detail.startsWith('https://signin.invalid\n'));
        assert.ok(!JSON.stringify(prompt).includes('omitted'));
        approve = true;
        const count = requests.length;
        const created = once(remote,'did-create-window');
        assert.ok(await page(login));
        [popup] = await created;
        assert.ok(popup instanceof BrowserWindow);
        const wc = popup.webContents;
        if (wc.isLoading()) await once(wc,'did-finish-load');
        assert.equal(wc.session,remote.session);
        assert.equal(await wc.executeJavaScript("typeof window.meeting + '/' + typeof require"), 'undefined/undefined');
        assert.equal(await wc.executeJavaScript(media,true), 'denied');
        assert.equal(requests.length,count + 1);
        console.log('OFFLINE_AUTH_PERMISSIONS_OK');
    } finally {
        popup?.destroy();
        dialog.showMessageBoxSync = original;
    }
}

module.exports.captureApp = captureApp;
module.exports.intercept = (wc, sharing) => {
    wc.session.setDisplayMediaRequestHandler((_request, done) => done({}));
    wc.session.protocol.handle('https', request => {
        if (!sharing && new URL(request.url).origin === 'https://signin.invalid') {
            return new Response('<!doctype html><title>Offline authentication</title>', { headers:{ 'Content-Type':'text/html' } });
        }
        assert.equal(new URL(request.url).origin, 'https://meet.invalid');
        return new Response(fixture(sharing), { headers:{ 'Content-Type':'text/html' } });
    });
};
