const assert = require('node:assert/strict');
const {setTimeout:delay} = require('node:timers/promises');
function routeShares(scenario,{relayGuestLeave=false}={}) {
    const inbox = ['',''];
    const sent = ['',''];
    scenario.route = (xml,jid,index)=>{
        const from = xml.match(/<presence [^>]*to="([a-z0-9.]+@conference.meet.invalid\/[a-zA-Z0-9_-]+)"/)?.[1];
        const prop = xml.match(/<jitsi_participant_plusShare[^>]*>[a-z0-9:_-]+<\/jitsi_participant_plusShare>/i)?.[0];
        // Real MUCs notify the remaining participant when the guest leaves.
        // Without this, an unanswered P2P offer can stall the SDK track queue.
        if (relayGuestLeave && index===1 && from && /<presence [^>]*type="unavailable"/.test(xml)) {
            inbox[0] += '<presence xmlns="jabber:client" type="unavailable" from="'+from+'"><x xmlns="http://jabber.org/protocol/muc#user"><item role="none" affiliation="none"/></x></presence>';
        } else if (from && prop && prop!==sent[index]) {
            sent[index] = prop;
            inbox[1-index] += '<presence xmlns="jabber:client" from="'+from+'"><x xmlns="http://jabber.org/protocol/muc#user"><item role="participant" affiliation="member" jid="'+jid+'"/></x>'+prop+'</presence>';
        }
        const value = inbox[index];
        inbox[index] = '';
        return value;
    };
    return sent;
}
module.exports = async function({win,key,view,js,page,wait,click,shot,size,scenario}) {
    const sent=routeShares(scenario);
    scenario.created=Date.now()-900000;
    if (process.argv.includes('--step=recovery')) {
        return require('./sdk-recovery.cjs')({view,js,page,wait,click,key,shot,scenario});
    }
    await click('host');
    await click('joinNow');
    if (await js("$('trust').open")) await click('trustNow');
    const {current} = require('./sdk-login.cjs');
    await wait(()=>current()?.isVisible() && !current().webContents.isLoading()
        && current().webContents.getURL().startsWith('https://login.invalid/'),'IdP');
    current().setContentSize(500,600);
    await click('ok',current().webContents);
    await wait(async()=>view() && !view().isLoading() && await page("typeof joined!=='undefined' && joined"),'meeting');
    assert.ok(await page('!!connection.token'));
    if (process.argv.includes('--step=pw')) return require('./sdk-pw.cjs')({win,key,view,page,wait,click,shot,scenario});
    if(!process.env.XDG_SESSION_TYPE.includes('wayland'))await require('./member-float.cjs').basic({tap:id=>click(id,view()),click,wait,shot,key,page,win});
    const result = await page(`(async()=>{
        const c=new AudioContext(), flags=conference.options.config;
        flags.testing={allowMultipleTracks:true};
        const make=()=>sdk.createLocalTracksFromMediaStreams([{mediaType:'audio',stream:c.createMediaStreamDestination().stream}])[0];
        const a=make(), b=make(), d=make();
        await conference.addTrack(a);
        await conference.addTrack(b);
        const before=a.getSourceName()!==b.getSourceName();
        await conference.removeTrack(a);
        await conference.addTrack(d);
        const after=b.getSourceName()!==d.getSourceName();
        for(const t of [a,b,d]) await t.dispose();
        await c.close();
        delete flags.testing;
        return {before,after};
    })()`);
    console.log('SDK_DUAL_SOURCE_DISTINCT',result);
    assert.ok(result.before);
    const wc = view(), tap = id=>click(id,wc);
    assert.equal(await page("client.share('start',{independent:false,systemAudio:true})"),false);
    await tap('shareButton');
    const portal = process.env.XDG_SESSION_TYPE==='wayland';
    assert.equal(await page("$('picture').options[0].textContent"),portal?'由系统选择':'整屏');
    if (portal) {
        assert.ok(await page("$('scope').textContent.includes('系统窗口')"));
        scenario.displayError='missing';
    }
    assert.equal(await page("getComputedStyle($('independent').closest('label')).userSelect"),'none');
    await shot('create');
    await tap('independent');
    await shot('ordinary');
    await tap('shareStart');
    await wait(()=>page("conference.getLocalTracks().some(t=>t.getVideoType()==='desktop')"),'desktop');
    await shot('capturing');
    const checkSelf = require('./sdk-selfview.cjs');
    const selfApi = {page,tap,wait,shot,click,scenario,wc};
    assert.ok(await page("$('selfView').hidden"));
    const preview = await checkSelf(selfApi);
    await tap('stopShare');
    await wait(()=>page("!conference.getLocalTracks().length"),'release');
    await wait(()=>preview.isDestroyed(),'stop closes preview');
    // After the sender stops, only the meeting meter samples this PC.
    const priorTick=await page('ordinarySample[0]');
    await wait(()=>page('ordinarySample[0]>'+priorTick),'ordinary transport final sample');
    await page('window.selfTest.cleanup();void 0');
    scenario.displayError=undefined;
    console.log('SCREEN_OK');
    await tap('audio');
    await wait(()=>page("local.has('audio')"),'mic');
    assert.ok(await page("local.get('audio').source.getSettings().echoCancellation && local.get('audio').source.getSettings().noiseSuppression"));
    await tap('shareButton');
    assert.ok(await page("$('independent').checked && $('sound').value==='yes'"));
    await page("document.querySelector('summary').id='expand'");
    await tap('expand');
    assert.equal(await page("getComputedStyle($('fps')).userSelect"),'text');
    assert.equal(await page("$('preset').value"),'balanced');
    await page("$('fps').value='16';$('fps').dispatchEvent(new Event('input'))");
    await tap('soundLink');
    await page("$('audioPreset').value='custom';$('audioPreset').dispatchEvent(new Event('change'))");
    await shot('quality');
    await tap('soundBack');
    assert.ok(await page("$('preset').value==='custom' && $('fps').value==='16'"));
    await size(400,490);
    await shot('custom');
    await page(`
        const original = conference.constructor.prototype.setLocalParticipantProperty;
        conference.constructor.prototype.setLocalParticipantProperty=function(...args){
            if(this!==conference) window.aux=this;
            return original.apply(this,args);
        };void 0`);
    await tap('shareStart');
    await wait(()=>page("$('progress').textContent.includes('正在采集') && media.active"),'combo');
    await shot('bound');
    assert.equal(await page("client.share('start',{independent:true,video:true})"),false);
    assert.ok(!scenario.leaked && sent.every(Boolean));
    assert.ok(await page(`(()=>{
        const video=[],audio=[],rtc=aux.rtc,old=rtc._channel;
        rtc._channel={isOpen:()=>true,sendReceiverAudioSubscriptionMessage:m=>audio.push(m),
            sendReceiverVideoConstraintsMessage:m=>video.push(m)};
        try {
            for(const e of ['DATA_CHANNEL_OPENED','CONNECTION_RESTORED']){
                const a=audio.length,v=video.length;
                aux.eventEmitter.emit(sdk.events.conference[e]);
                if (audio.length===a || video.length===v) return false;
            }
            return video.every(m=>m.lastN===0 && !m.defaultConstraints.maxHeight)
                && audio.every(m=>!m.all && !m.include.length) && !aux.isP2PEnabled();
        } finally { rtc._channel=old; }
    })()`));
    console.log('BIND_BRIDGE_REPLAY_OK');
    await tap('shareClose');
    await size(1024,720);
    await tap('mixButton');
    await shot('mix');
    await tap('mixClose');
    const streams = page('('+require('./sdk-streams.cjs').toString()+')()').catch(error=>{
        // Only emit failure categories, never serialize an SDK or SDP error.
        console.log('LOOP_FAILED',error.name==='TypeError'?'type':'measurement');
        return null;
    });
    await wait(()=>page("!!window.loopReady"),'loopback');
    await tap('mixButton');
    await require('./sdk-trim.cjs')({page,wait,wc,tap,key,shot,size});
    await shot('remote-mix');
    await tap('mixClose');
    await require('./sdk-bar.cjs')({tap,wc,page,wait,shot,key,size});
    const {BrowserWindow} = require('electron');
    const watch = async id=>{
        await tap(id);
        const find = ()=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/viewer.html'));
        await wait(()=>find()?.isVisible() && find().webContents.executeJavaScript("!document.querySelector('canvas').hidden"),'viewer');
        const window = find();
        assert.ok(window.webContents.isAudioMuted());
        await shot(id,window.webContents);
        return window;
    };
    await key(wc,'W');
    await shot('layout-menu',wc);
    await tap('layout-speaker');
    assert.equal(await page("$('tiles').dataset.layout"),'speaker');
    await shot('speaker-share');
    const [px,py]=await page(`(()=>{
        const video=tiles.get('sample').querySelector('video:not([hidden])');
        const r=video.getBoundingClientRect();
        return [Math.floor(r.x+r.width/2),Math.floor(r.y+r.height/2)];
    })()`);
    for(const clickCount of [1,2])for(const type of ['mouseDown','mouseUp'])
        wc.sendInputEvent({type,x:px,y:py,button:'left',clickCount});
    await wait(()=>page("!!$('unpinMember') && tiles.get('sample').classList.contains('lead') && tiles.get('cast').hidden"),'pinned bound screen owner');
    const large = await watch('detach');
    assert.ok(await page("!!$('unpinMember') && media.active"));
    if (portal) await require('./viewer-pan.cjs')({large,click,shot,wait});
    await click('close',large.webContents);
    await wait(()=>large.isDestroyed(),'viewer close');
    await tap('unpinMember');
    assert.equal(await page("$('tiles').dataset.layout"),'speaker');
    console.log('PIN_BOUND_VIEWER_OK');
    const floating = await watch('float');
    await tap('shareButton');
    await checkSelf(selfApi,floating);
    await tap('shareClose');
    assert.ok(await floating.webContents.executeJavaScript(`document.getElementById('fit').textContent==='适应'
        && document.querySelector('main').scrollLeft===0 && document.querySelector('main').scrollTop===0`));
    const members=require('./member-float.cjs');
    const api={tap,click,wait,shot,key,page,win};
    const strip=await members.scene(api);
    await tap('chatButton');
    await tap('chatEdit');
    await wc.insertText('先看画面，再一起讨论。');
    await tap('chatSend');
    await wait(()=>page("!!document.querySelector('.ownMessage')"),'message in meeting');
    await shot('meeting-chat',wc);
    await tap('mixButton');
    assert.ok(await page("!!$('chatPanel') && $('mixer').open && $('mixRows').querySelectorAll('input').length===2"));
    await shot('sidebars',wc);
    assert.ok(await page("!!$('chatPanel') && $('chatPanel').getBoundingClientRect().right<=$('tiles').getBoundingClientRect().left && $('tiles').getBoundingClientRect().right<=$('mixer').getBoundingClientRect().left"));
    assert.ok(await strip.ready());
    for(const target of [strip.wc,floating.webContents]){
        assert.ok(target.isAudioMuted());
        assert.ok(await target.executeJavaScript("!document.querySelector('audio,video')&&!document.body.textContent.includes('先看画面')"));
    }
    await shot('meeting-mix',wc);
    await tap('mixClose');
    await tap('chatClose');
    console.log('MEMBER_CHAT_MIX_OK');
    members.sample('concurrent',strip.win);
    await page('window.viewerReady=true');
    await wait(()=>page('!!window.viewerOnly'),'viewer remains subscribed');
    await click('close',floating.webContents);
    await wait(()=>floating.isDestroyed(),'floating close');
    await page('window.watchMembers=true');
    await wait(()=>page('!!window.stripOnly'),'member window only');
    if(!require('electron').app.commandLine.hasSwitch('headless')){
        strip.win.minimize();
        await wait(()=>strip.win.isMinimized()&&page('window.memberRequest===0'),'minimize releases request');
        strip.win.restore();
        await wait(()=>page('window.memberRequest===2160'),'restore requests frames');
        await wait(strip.ready,'restored member frames');
        console.log('MEMBER_MINIMIZE_OK');
    }
    await strip.hover();
    await strip.touch('layout');
    await wait(()=>strip.read("document.getElementById('layout').textContent==='姓名条'"),'only speaker bar');
    await page('window.memberStripDone=true');
    await wait(()=>page('!!window.noneVisible'),'no views');
    await strip.touch('close');
    await wait(()=>strip.win.isDestroyed(),'strip close');
    await require('node:timers/promises').setTimeout(350);
    members.sample('closed');
    console.log('MEMBER_VISIBILITY_OK');
    await key(wc,'W');
    await tap('layout-grid');
    console.log('SDK_TWO_VIEWS_OK');
    await shot('rtp');
    await size(400,490);
    await tap('shareButton');
    await wait(()=>page("$('screenStats').textContent.includes('发送通道已启用')"),'resumed stats');
    await shot('statistics');
    await page('window.readStats=true');
    const rows = await streams;
    assert.ok(rows);
    console.log('RTP_DELTAS',JSON.stringify(rows));
    assert.ok(rows.member.screen[1]>0 && rows.member.screen[2]>0);
    assert.equal(rows.cap,128000);
    assert.ok(rows.received.cross < -15 && rows.source.cross < -15 && rows.playback);
    assert.ok(rows.live.screen[2]>0 && rows.hidden.screen[1]===0 && rows.hidden.screen[2]===0 && rows.restored.screen[2]>0);
    assert.ok(rows.live.voice[2]>0 && rows.hidden.voice[2]<rows.live.voice[2]/10 && rows.restored.voice[2]>0);
    assert.ok(rows.live.system[2]>0 && rows.hidden.system[2]>0 && rows.restored.system[2]<rows.live.system[2]/10);
    assert.ok(await page('media.active && !aux.isP2PEnabled()'));
    scenario.lose('隔离失效');
    await wait(()=>page("media.active && local.has('audio') && aux.getLocalTracks().length===1 && aux.getLocalTracks()[0].getType()==='video'"),'audio-only revocation');
    await shot('lost');
    assert.ok(await page("$('shareError').textContent.includes('隔离失效') && $('sendSound').hidden"));
    assert.ok(!scenario.capturing);
    await tap('stopShare');
    await wait(()=>page("!media.active && !aux.getLocalTracks().length"),'combined release');
    console.log('REVOKED_OK');
    await size(1024,720);
    await tap('settings');
    await tap('qualityPage');
    assert.equal(await page("$('audioPreset').value"),'custom');
    await tap('resetSound');
    await tap('soundBack');
    await tap('dismiss');
    await tap('shareButton');
    await page("$('picture').value='';$('picture').dispatchEvent(new Event('change'))");
    assert.ok(await page("$('videoOptions').disabled && !$('soundLink').hidden"));
    await shot('sound-only');
    scenario.cancel = true;
    await tap('shareStart');
    await wait(()=>page("!media.active && !!$('shareError').textContent"),'reject');
    scenario.cancel = false;
    await tap('shareStart');
    await wait(()=>page("media.active && !!$('soundStats').textContent"),'sound only');
    assert.ok(await page("$('selfView').hidden"));
    assert.ok(await page("aux.getLocalTracks().length===1 && aux.getLocalTracks()[0].getType()==='audio'"));
    await tap('stopShare');
    await wait(()=>page("!media.active && !aux.getLocalTracks().length && local.size===1"),'stop guest');
    // Model helper failure before PCM and a short burst before the JVB
    // subscription takes effect. No Windows service or external bridge.
    scenario.nativeDelay=portal?255:71;
    const offset=scenario.states.length;
    await tap('shareButton');
    await tap('shareStart');
    await wait(()=>page("media.active && !!$('screenStats').textContent && $('sendSound').hidden"),'video fallback');
    await page(`(()=>{
        const pc={getTransceivers:()=>[],getStats:async()=>[{type:'inbound-rtp',kind:'audio',id:'initial',bytesReceived:512}]};
        aux.getActivePeerConnection=()=>({peerconnection:pc});
        setTimeout(()=>{
            const rtc=aux.rtc, old=rtc._channel;
            rtc._channel={isOpen:()=>true,sendReceiverAudioSubscriptionMessage(){},sendReceiverVideoConstraintsMessage(){}};
            try {aux.eventEmitter.emit(sdk.events.conference.DATA_CHANNEL_OPENED);}
            finally {rtc._channel=old;}
        },${portal?393:429});
    })()`);
    await wait(()=>scenario.states.slice(offset).some(e=>e.message?.startsWith('JVB idle')),'settled baseline');
    assert.ok(await page("media.active && !aux.getLocalTracks().some(t=>t.getType()==='audio') && local.has('audio')"));
    for(const code of ['NATIVE_ERROR','ISOLATION','DROP_ONLY','APPLIED','SHARE_ON']){
        assert.ok(scenario.states.slice(offset).some(e=>e.code===code),code);
    }
    await tap('stopShare');
    scenario.nativeDelay=0;
    console.log('HELPER_FALLBACK_FIXTURE_OK');
    await tap('shareButton');
    await page("$('sound').value='';$('sound').dispatchEvent(new Event('change'))");
    assert.ok(await page("$('soundLink').hidden"));
    await tap('shareStart');
    await wait(()=>page("media.active && !!$('screenStats').textContent"),'screen only');
    await page(`(()=>{
        let n=42;
        const pc={getTransceivers:()=>[],getStats:async()=>[{type:'inbound-rtp',id:'demo',kind:'audio',bytesReceived:n+=window.forwarding?80:0}]};
        aux.getActivePeerConnection=()=>({peerconnection:pc});
    })()`);
    await new Promise(done=>setTimeout(done,1650));
    assert.ok(await page("media.active && !aux.isP2PEnabled()"));
    await page("window.forwarding=true");
    await wait(()=>page("!media.active && $('shareError').textContent.includes('转发')"),'server ignored request');
    const {saved}=await js("window.meeting.diagnostics('export')");
    assert.match(saved,/^EverMeet-\d+\.jsonl$/);
    const report=require('node:fs').readFileSync(require('node:path').join(process.env.EVERMEET_UI_SHOTS,saved),'utf8');
    assert.doesNotMatch(report,/private-test-marker|小禾|Study|meet[.]invalid|https?:|fixture|jwt|cookie|eyJ/i);
    const logRows=report.trim().split('\n').slice(1).map(line=>JSON.parse(line));
    const native=logRows.findLast(r=>r.code==='NATIVE_ERROR'&&r.message?.endsWith('HRESULT=0x88890008'));
    assert.ok(native?.session && native.attempt && native.component==='helper');
    assert.ok(logRows.some(r=>r.code==='INBOUND' && r.attempt===native.attempt && r.message?.includes('baseline=512')));
    assert.ok(logRows.some(r=>r.code==='STOP_REASON' && r.attempt===native.attempt+1 && r.message==='inbound media'));
    console.log('RECEIVE_GUARD_OK');
    await tap('shareStart');
    await wait(()=>page("media.active && !!$('screenStats').textContent"),'guest rejoined');
    await page("aux.eventEmitter.emit(sdk.events.conference.KICKED);void 0");
    await wait(()=>page("!media.active && !aux.getLocalTracks().length && local.has('audio')"),'guest kicked');
    assert.ok(await page("$('shareError').textContent.includes('移出')"));
    console.log('KICK_CLEANUP_OK');
    await tap('shareStart');
    await wait(()=>page("media.active && !!$('screenStats').textContent"),'guest for policy rejection');
    await page("aux.eventEmitter.emit(sdk.events.conference.CONFERENCE_FAILED,sdk.errors.conference.MEMBERS_ONLY_ERROR);void 0");
    await wait(()=>page("!media.active && !aux.getLocalTracks().length && $('shareError').textContent.includes('访客')"),'guest policy');
    await shot('guest-policy');
    console.log('GUEST_DENIED_OK');
    await tap('shareClose');
    await tap('shareButton');
    await tap('independent');
    scenario.cancel = true;
    await tap('shareStart');
    await wait(()=>page("!media.active && !!$('shareError').textContent"),'picker denial');
    scenario.cancel = false;
    const cases = [['reader','无法读取'],['denied','未放行'],['ended','停止输出']];
    if (portal) cases.push(['extra','单一视频轨'],['cancel','未选择画面'],['multiple','唯一']);
    else cases.push(['window','整屏']);
    for (const [mode,label] of cases) {
        scenario.displayError = mode;
        await tap('shareStart');
        await wait(()=>page("!media.active && $('shareError').textContent.includes('"+label+"')"),'source after selection');
        assert.ok(await page("!$('shareError').textContent.includes('private-test-marker') && !conference.getLocalTracks().some(t=>t.getVideoType?.()==='desktop')"));
        await shot('portal-'+mode);
    }
    scenario.displayError = undefined;
    console.log(portal?'PORTAL_FIXTURE_OK':'POST_PICKER_OK');
    await tap('shareStart');
    await wait(()=>page("media.active && !!$('screenStats').textContent"),'regular restart');
    await tap('shareClose');
    const recall=await members.open(api);
    await page('conference.eventEmitter.emit(sdk.events.conference.CONNECTION_INTERRUPTED);void 0');
    await wait(()=>recall.win.isDestroyed(),'members released on disconnect');
    await wait(()=>page('!media.active && !local.size && !conference.getLocalTracks().length'),'interrupted');
    await page('conference.eventEmitter.emit(sdk.events.conference.CONNECTION_RESTORED);void 0');
    assert.ok(await page('!media.active && !local.size && !interrupted'));
    assert.ok(await page("!$('sharing').open"));
    await tap('exit');
    await wait(()=>!view(),'exit');
    assert.ok(!scenario.leaked);
    await click('joinGuest');
    await js("$('url').value='https://meet.invalid/NextRoom'");
    await click('joinNow');
    await wait(async()=>view() && !view().isLoading() && await page("typeof joined!=='undefined' && joined"),'new meeting');
    assert.ok(await page("!media.active && !local.size && !$('sharing').open"));
    // Let Strophe issue and retry a real XHR in the admitted room.
    const stale = view();
    const before = scenario.states.length;
    scenario.dropNextPost = true;
    await wait(()=>scenario.states.slice(before).some(e=>e.stage==='bosh' && e.code==='TRANSIENT'),'transient BOSH');
    assert.ok(scenario.failedRid);
    try { await wait(()=>scenario.recoveredPost,'next BOSH request'); }
    catch {
        console.log('RECOVERY_FLAGS',scenario.states.slice(before).slice(-12).map(e=>e.code).join(' '));
        throw Error('BOSH did not resume');
    }
    assert.ok(view()===stale && await page('joined && !closed && !detached'));
    console.log('BOSH_TRANSIENT_OK');
    await page(`for(let i=0;i<2;i++) connection.xmpp.eventEmitter.emit(sdk.events.connection.CONNECTION_DISCONNECTED);
        conference.eventEmitter.emit(sdk.events.conference.CONNECTION_INTERRUPTED);void 0`);
    await wait(()=>page("detached && $('retryCall').textContent==='重新加入'"),'explicit rejoin only');
    await delay(2100);
    assert.ok(view()===stale && !stale.isDestroyed());
    await click('retryCall',stale);
    await wait(async()=>view() && view()!==stale && stale.isDestroyed() && await page("typeof joined!=='undefined' && joined && !staged"),'new guest admitted');
    assert.ok(await page("!local.size && !media.active && !interrupted"));
    console.log('RETRY_VIEW_OK');
    const last = view();
    const again={...api,tap:id=>click(id,last)};
    const crash=await members.open(again);
    await members.crash(crash,api);
    const replacement=await members.open(again);
    await wait(()=>replacement.read("!document.querySelector('canvas') && !!document.querySelector('.tile b')"),'no old frame');
    await click('shareButton',last);
    await page("$('picture').value='';$('picture').dispatchEvent(new Event('change'))");
    await click('shareStart',last);
    await wait(()=>scenario.capturing && page("media.active"),'capture in new room');
    win.close();
    await wait(()=>last.isDestroyed() && !scenario.capturing,'closing while sharing');
    assert.ok(replacement.win.isDestroyed());
    console.log('MEMBER_CRASH_REOPEN_OK');
    console.log('MEDIA_RECOVERY_OK');
};

module.exports.routeShares=routeShares;
