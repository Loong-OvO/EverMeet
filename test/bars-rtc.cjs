// Real application, two isolated conference pages and a private compositor.
// Only the Jitsi room/signalling, local displays and participants are fixtures.
// Do not replace plusCall, meetingStats, the media IPC or the popup model.
const assert = require('node:assert/strict');
const {setTimeout:delay} = require('node:timers/promises');

module.exports = async function verify({win,source,readGuest,js,wait,web,top,tool,tap,shot,detail,views}) {
    // Remap the fixture at its measurement size before starting either PC.
    // On virtual Xwayland, growing the mapped window can leave the new
    // right-hand area painted but unreachable by the compositor pointer.
    win.hide();
    win.setContentSize(1360,835);
    win.center();
    win.show();
    win.focus();
    await delay(450);
    assert.deepEqual(win.getContentSize(),[1360,835]);
    const fields = () => detail(`Object.fromEntries([...document.querySelectorAll('#fields dt')]
        .map(dt => [dt.textContent,dt.nextElementSibling.textContent]))`);
    const label = "document.querySelector('small').textContent='离线 WebRTC'";
    await js('meeting.onMedia(d => {window.packet=d;window.sequence=(window.sequence||0)+1});void 0');
    const next = async () => wait('window.sequence > ' + (await js('window.sequence||0')));
    const stats = () => js('window.packet?.meetingStats');
    await web(label + ';window.enter();window.present=true;window.startStats(true)');
    await wait('window.packet?.meetingStats?.network.downBps>0');
    assert.match(await js("document.querySelector('#duration').innerText"),/^本机 /);
    await tool('share');
    await top('launch');
    await wait("!document.querySelector('#stop').hidden");
    const guest = readGuest();
    assert.ok(guest.isAudioMuted() && guest.session !== source().session);
    const share = code => guest.executeJavaScript(code,true);
    await share('window.present=true');
    await wait("window.packet.message.includes('正在确认')");
    const [first,second] = await Promise.all([web('window.link'),share('window.link')]);
    await web('window.partner='+JSON.stringify(second));
    await share('window.partner='+JSON.stringify(first));
    await wait('window.packet.capture?.paired');
    await share('navigator.mediaDevices.getDisplayMedia({video:true}).then(s=>{window.testStream=s;return startStats(true)})');
    win.focus();
    await delay(450);
    await top('close');
    await wait('window.packet.screenSender && window.packet.meetingStats?.guest?.sharingMs>0 && window.packet.meetingStats.guest.network.downBps>0');
    assert.ok(await web('decoded()') && await share('decoded()'));
    await top('network');
    assert.ok(views()[2].getVisible());
    function format(value,base,units) {
        if (value == null) return '未知';
        let index = 0;
        while (value >= base && index < units.length-1) { index++; value /= base; }
        return Number(value.toFixed(2))+' '+units[index];
    }
    const rate = n => format(n,1000,['bps','kbps','Mbps','Gbps']);
    const size = n => format(n,1024,['B','KiB','MiB','GiB']);
    async function checkPopup(isGuest) {
        await next();
        await delay(100);
        const current = await stats();
        const {network:main,guest:{network:independent},total} = current;
        for (const field of ['upBps','downBps','sentBytes','receivedBytes']) {
            assert.ok(main[field]>0 && independent[field]>0,field);
            assert.equal(total[field],main[field]+independent[field],field);
        }
        assert.equal(total.sharingMs,current.guest.sharingMs);
        assert.equal(current.sharingMs,0);
        assert.equal(current.meetingMs,null);
        assert.ok(!JSON.stringify(current).match(/series|candidate|meet\.invalid|ep-alpha|token/i));
        const observed = await fields();
        const net = isGuest ? independent : main;
        const samples = await (isGuest ? share : web)('window.transports');
        const i = samples.findIndex(r => r.sent === net.sentBytes && r.received === net.receivedBytes);
        assert.ok(i > 0,'no matching Chromium transport sample');
        const a = samples[i-1], b = samples[i];
        for (const [name,counter,key] of [['上传速率','sent','upBps'],['下载速率','received','downBps']]) {
            const bps = Math.round((b[counter]-a[counter])*8000/(b.time-a.time));
            assert.equal(net[key],bps);
            assert.equal(observed[name],rate(bps));
        }
        for (const [name,value] of [['可用上行（估计）',b.up],['可用下行（估计）',b.down]]) {
            assert.equal(observed[name],rate(value == null ? null : Math.round(value)));
        }
        assert.equal(observed['累计上传'],size(b.sent));
        assert.equal(observed['累计下载'],size(b.received));
        assert.equal(observed['本场合计上传'],size(total.sentBytes));
        assert.equal(observed['本场合计下载'],size(total.receivedBytes));
        await shot(isGuest ? 'rtc-share' : 'rtc-main');
        assert.deepEqual(await fields(),observed,'sample changed during screenshot');
        console.log(isGuest ? 'RTC_SHARE' : 'RTC_MAIN',JSON.stringify({main,independent,total,observed}));
    }
    await checkPopup(false);
    await tap(2,'link');
    await checkPopup(true);
    await top('duration');
    const duration = await fields();
    assert.equal(duration['全会时长'],'未知');
    assert.notEqual(duration['本次独立共享'],'00:00:00');
    await shot('rtc-duration');
    await tap(2,'dismiss');
    await tool('stop');
    await wait('!window.packet.sharing && !window.packet.meetingStats.guest');
    assert.ok(guest.isDestroyed());
    const stopped = await stats();
    const extra = stopped.total.receivedBytes - stopped.network.receivedBytes;
    assert.ok(extra > 0 && stopped.total.sharingMs > 0);
    await next();
    const later = await stats();
    assert.equal(later.total.receivedBytes-later.network.receivedBytes,extra);
    assert.equal(later.total.sharingMs,stopped.total.sharingMs);
    assert.equal(later.total.downBps,later.network.downBps);
    await top('network');
    assert.equal(await detail("document.getElementById('link').hidden"),true);
    await shot('rtc-stopped');
    await tap(2,'dismiss');

    // Interrupt the room without replacing its PC, then explicitly recreate
    // the page via the actual retry button. No hand-written statistics.
    await web('APP.conference._room.isConnectionInterrupted=()=>true;void 0');
    await wait("!window.packet.joined && window.packet.meetingStats?.phase==='reconnecting'");
    const pause = await stats();
    assert.equal(pause.network.status,'offline');
    assert.equal(pause.total.downBps,null);
    assert.equal(pause.total.sharingMs,stopped.total.sharingMs);
    await next();
    assert.equal((await stats()).joinedMs,pause.joinedMs);
    await top('network');
    assert.equal((await fields())['下载速率'],'未知');
    await shot('rtc-paused');
    await tap(2,'dismiss');
    const old = source();
    await tool('retry');
    await wait("window.packet.meetingStats?.network.status==='stale'");
    assert.ok(old.isDestroyed() && old !== source());
    await web(label+';window.enter();window.startStats(true)');
    await wait('window.packet.joined && window.packet.meetingStats.network.downBps>0');
    const retry = await stats();
    assert.ok(retry.joinedMs >= pause.joinedMs);
    const incoming = await web('window.transports.map(r=>r.received)');
    assert.ok(incoming.includes(retry.total.receivedBytes-pause.total.receivedBytes));
    assert.equal(retry.total.receivedBytes-retry.network.receivedBytes,extra);
    await top('network');
    await shot('rtc-retry');
    await tap(2,'dismiss');
    await tool('leave');
    await top('confirm');
    await wait("!!document.querySelector('#joinNow').offsetWidth");
    await js("document.querySelector('#url').value='https://meet.invalid/NextRoom'");
    await top('joinNow');
    await wait("!!document.querySelector('#summary').offsetWidth");
    if (source().isLoading()) await require('node:events').once(source(),'did-finish-load');
    await web('window.enter()');
    await wait('window.packet.joined && window.packet.meetingStats?.joinedMs===0');
    const fresh = await stats();
    assert.equal(fresh.total.receivedBytes,null);
    assert.equal(fresh.total.sharingMs,0);
    assert.equal(fresh.guest,null);
    assert.equal(fresh.meetingMs,null);
    console.log('RTC_HOST_POPUP_OK');
};
