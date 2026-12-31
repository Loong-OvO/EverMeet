const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { once } = require('node:events');
const delay = ms => new Promise(resolve => setTimeout(resolve,ms));

// Deliberately small Jitsi adapter fixture, delivered without network access.
function fixture(sharing) {
    window.partner = '';
    window.link = '';
    const other = sharing ? 'local' : 'guest';
    const peer = { getId:()=>other, getDisplayName:()=> '共享测试', getProperty:()=>window.partner, getTracks:()=>[] };
    const item = (id, label, shared) => ({
        getId: () => id, getDisplayName: () => label, getProperty: () => undefined,
        getTracks: () => shared ? [{getVideoType: () => 'desktop', isMuted: () => false, isAudioTrack: () => false}] : []
    });
    const room = {
        isJoined: () => true, myUserId: () => sharing ? 'guest' : 'local',
        setLocalParticipantProperty: (_, link) => { window.link = link; }, getLocalTracks: () => [],
        getParticipants: () => [item('ep-alpha','小满',true),item('ep-beta','小满',true), ...(window.present ? [peer] : [])]
    };
    let mic = false, camera = false;
    window.APP = {
        conference: { _room:room, isLocalAudioMuted: () => !mic, isLocalVideoMuted: () => !camera,
            toggleAudioMuted: () => { mic = !mic; }, toggleVideoMuted: () => { camera = !camera; },
            hangup: () => { room.isJoined = () => false; } },
        store: { getState: () => ({'features/chat':{},'features/participants-pane':{}}),
            dispatch: action => { document.body.textContent = '本地交互夹具 · ' + action.type; } }
    };
}

module.exports = async (win, source, readGuest) => {
    const directory = path.resolve(__dirname,'../../preview2-shots');
    await fs.mkdir(directory,{recursive:true});
    const wc = win.webContents;
    wc.on('console-message', e => { if (e.level === 'error') console.log(e.message.slice(0,100)); });
    const js = script => wc.executeJavaScript(script,true);
    const wait = async expression => {
        for (let i=0;i<34;i++) {
            if (await js(expression)) return;
            await delay(100);
        }
        throw Error('timeout '+expression);
    };
    const click = async id => {
        wc.focus();
        const [x,y] = await js(`(() => {
            const el = document.getElementById('${id}');
            if (!document.body.classList.contains('active') || el.closest('#drawer')) el.scrollIntoView({block:'nearest'});
            const r = el.getBoundingClientRect();
            return [Math.floor(r.x+r.width/2),Math.floor(r.y+r.height/2)];
        })()`);
        await delay(100);
        for (const type of ['mouseMove','mouseDown','mouseUp']) wc.sendInputEvent({type,x,y,button:'left',clickCount:1});
        await delay(180);
    };
    const capture = async name => {
        await delay(350);
        const image = await win.capturePage();
        assert.ok(!image.isEmpty());
        await fs.writeFile(path.join(directory,name+'.png'),image.toPNG());
    };
    const type = async (id,text) => { await click(id); await wc.insertText(text); };
    await js('localStorage.clear()');
    wc.reload();
    await once(wc,'did-finish-load');
    await type('url','https://meet.invalid/Study');
    await type('name','小禾');
    await capture('01-lobby');
    await js("window.originalGum=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('','NotAllowedError')};void 0");
    await click('micTest');
    await wait("document.querySelector('#check').innerText.includes('拒绝')");
    await capture('02-denied');
    await js("document.getElementById('isolation').open=true;document.getElementById('isolation').scrollIntoView();void 0");
    await capture('02-isolation');
    await js("document.getElementById('isolation').open=false;void 0");
    await js("navigator.mediaDevices.getUserMedia=window.originalGum;void 0");
    await click('micTest');
    await click('camTest');
    await wait("!!document.querySelector('video').srcObject && document.querySelector('#micTest').textContent.includes('停止')");
    await js("document.querySelector('main').scrollIntoView()");
    assert.equal(await js('document.getElementById("preview").srcObject.getVideoTracks()[0].getSettings().deviceId.length>0'), true);
    await capture('02-devices');
    await click('remember');
    await click('joinNow');

    await wait("!document.querySelector('#mic').disabled");
    await js("window.scrollTo(0,0)");
    const remote = source();

    assert.equal(await remote.executeJavaScript('typeof window.meeting'), 'undefined');
    await click('mic'); await click('camera'); await click('chat');
    await delay(1200);
    await wait("document.querySelector('#mic').getAttribute('aria-pressed')==='true' && document.querySelector('#camera').getAttribute('aria-pressed')==='true'");
    assert.match(await remote.executeJavaScript('document.body.textContent'),/OPEN_CHAT/);
    await click('people');
    assert.match(await remote.executeJavaScript('document.body.textContent'),/PARTICIPANTS_PANE_OPEN/);
    await click('tools');
    await wait("document.querySelectorAll('#mix article').length===2");
    await capture('03-meeting-fixture');
    await click('launch');
    await wait("!document.querySelector('#stop').hidden");
    const guest = readGuest();
    assert.equal(guest.isAudioMuted(),true);
    assert.notEqual(guest.session,remote.session);
    for (const page of [remote,guest]) await page.executeJavaScript('window.present=true');
    await wait("document.querySelector('#status').textContent.includes('正在确认')");
    const owner = await remote.executeJavaScript('window.link');
    const link = await guest.executeJavaScript('window.link');
    assert.match(link,/^1:guest:local:/);
    assert.match(owner,/^1:owner:guest:/);
    await remote.executeJavaScript('window.partner='+JSON.stringify(link));
    await guest.executeJavaScript('window.partner='+JSON.stringify(owner));
    await wait("document.querySelector('#status').textContent.includes('已确认')");
    await capture('03-binding-fixture');
    await remote.executeJavaScript("window.partner=''");
    await wait("document.querySelector('#stop').hidden");
    assert.ok(guest.isDestroyed());
    await remote.executeJavaScript('window.present=false');
    await wait("document.querySelectorAll('#mix article').length===2");
    await js("document.getElementById('quality').value='custom'; document.getElementById('quality').onchange()");
    win.setContentSize(475,670);
    await delay(400);
    await capture('04-compact');
    wc.sendInputEvent({type:'keyDown',keyCode:'Escape'});
    wc.sendInputEvent({type:'keyUp',keyCode:'Escape'});
    await wait("document.getElementById('drawer').hidden");
    await click('tools');
    assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'),true);
    await js("document.getElementById('mix').scrollIntoView()");
    await capture('05-mix-fixture');
    await remote.executeJavaScript('window.APP.conference._room.isJoined=()=>false;void 0');
    await wait("document.querySelector('#mic').disabled");
    await capture('06-disconnected-fixture');
    await click('retry');
    await wait("!document.querySelector('#mic').disabled");
    assert.ok(remote.isDestroyed());
    await click('leave');
    await wait("!document.querySelector('form').hidden");
    await wait("document.querySelector('#recent button') !== null");
    await click('clear');
    assert.equal(await js('localStorage.rooms || ""'),'');
    console.log('INTERACTION_OK');
};
module.exports.intercept = (wc,sharing) => {
    wc.session.protocol.handle('https', request => {
        assert.equal(new URL(request.url).origin,'https://meet.invalid');
        return new Response('<!doctype html><meta charset=utf-8><body style="background:#12192c;color:#c8ddef;display:grid;place-items:center;height:90vh;font:24px system-ui">本地交互夹具 · 无会议网络<script>(' + fixture.toString() + ')(' + Boolean(sharing) + ')</script>',{
            headers:{'Content-Type':'text/html'}
        });
    });
};
