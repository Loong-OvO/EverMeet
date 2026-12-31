const assert = require('node:assert/strict');
module.exports = async function({win,view,js,page,wait,click,shot,size,scenario}) {
    const inbox = ['',''];
    const sent = ['',''];
    scenario.route = (xml,jid,index)=>{
        const from = xml.match(/<presence [^>]*to="([a-z0-9.]+@conference.meet.invalid\/[a-zA-Z0-9_-]+)"/)?.[1];
        const prop = xml.match(/<jitsi_participant_plusShare[^>]*>[a-z0-9:_-]+<\/jitsi_participant_plusShare>/i)?.[0];
        if (from && prop && prop!==sent[index]) {
            sent[index] = prop;
            inbox[1-index] += '<presence xmlns="jabber:client" from="'+from+'"><x xmlns="http://jabber.org/protocol/muc#user"><item role="participant" affiliation="member" jid="'+jid+'"/></x>'+prop+'</presence>';
        }
        const value = inbox[index];
        inbox[index] = '';
        return value;
    };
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
    await tap('shareButton');
    await shot('create');
    await tap('independent');
    await shot('ordinary');
    await tap('shareStart');
    await wait(()=>page("conference.getLocalTracks().some(t=>t.getVideoType()==='desktop')"),'desktop');
    await shot('capturing');
    await tap('stopShare');
    await wait(()=>page("!conference.getLocalTracks().length"),'release');
    console.log('SCREEN_OK');
    await tap('audio');
    await wait(()=>page("local.has('audio')"),'mic');
    assert.ok(await page("local.get('audio').source.getSettings().echoCancellation && local.get('audio').source.getSettings().noiseSuppression"));
    await tap('shareButton');
    assert.ok(await page("$('independent').checked && $('sound').value==='yes'"));
    await page("document.querySelector('summary').id='expand'");
    await tap('expand');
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
    try {
        await wait(()=>page("$('progress').textContent.includes('正在采集') && media.active"),'combo');
    } catch(e) {
        console.log('STATE',JSON.stringify(await page("[media.active, $('progress').textContent,$('shareError').textContent, $('sharing').open, !!window.aux && aux.getLocalTracks().length,local.size]")));
        await shot('debug');
        console.log('BIND_STATUS',sent.map(Boolean),await page("[!!window.aux,conference.getParticipants().length]"));
        throw e;
    }
    await shot('bound');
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
    const streams = page('('+require('./sdk-streams.cjs').toString()+')()');
    await wait(()=>page("!!window.loopReady"),'loopback');
    await tap('mixButton');
    await shot('remote-mix');
    await tap('mixClose');
    await new Promise(resolve=>setTimeout(resolve,500));
    await shot('rtp');
    await tap('shareButton');
    await shot('statistics');
    const rows = await streams;
    console.log('RTP_DELTAS',JSON.stringify(rows));
    assert.equal(rows.cap,128000);
    assert.ok(rows.received.cross < -15 && rows.source.cross < -15 && rows.playback);
    assert.ok(rows.live.screen[2]>0 && rows.hidden.screen[1]===0 && rows.hidden.screen[2]===0 && rows.restored.screen[2]>0);
    assert.ok(rows.live.voice[2]>0 && rows.hidden.voice[2]<rows.live.voice[2]/10 && rows.restored.voice[2]>0);
    assert.ok(rows.live.system[2]>0 && rows.hidden.system[2]>0 && rows.restored.system[2]<rows.live.system[2]/10);
    assert.ok(await page('media.active && !aux.isP2PEnabled()'));
    scenario.lose('隔离失效');
    await wait(()=>page("!media.active && local.has('audio') && !aux.getLocalTracks().length"),'isolation');
    await shot('lost');
    assert.equal(await page("$('shareError').textContent"),'隔离失效');
    console.log('REVOKED_OK');
    await tap('shareClose');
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
    assert.ok(await page("aux.getLocalTracks().length===1 && aux.getLocalTracks()[0].getType()==='audio'"));
    await tap('stopShare');
    await wait(()=>page("!media.active && !aux.getLocalTracks().length && local.size===1"),'stop guest');
    await tap('shareButton');
    await page("$('sound').value='';$('sound').dispatchEvent(new Event('change'))");
    assert.ok(await page("$('soundLink').hidden"));
    await tap('shareStart');
    await wait(()=>page("media.active && !!$('screenStats').textContent"),'screen only');
    await page("aux.getActivePeerConnection=()=>({peerconnection:{getStats:async()=>[{type:'inbound-rtp',bytesReceived:42}]}});void 0");
    await wait(()=>page("!media.active && $('shareError').textContent.includes('转发')"),'server ignored request');
    console.log('RECEIVE_GUARD_OK');
    await tap('shareClose');
    await tap('shareButton');
    await tap('independent');
    scenario.cancel = true;
    await tap('shareStart');
    await wait(()=>page("!media.active && !!$('shareError').textContent"),'picker denial');
    scenario.cancel = false;
    await tap('shareStart');
    await wait(()=>page("media.active && !!$('screenStats').textContent"),'regular restart');
    await page('conference.eventEmitter.emit(sdk.events.conference.CONNECTION_INTERRUPTED);void 0');
    await wait(()=>page('!media.active && !local.size && !conference.getLocalTracks().length'),'interrupted');
    await page('conference.eventEmitter.emit(sdk.events.conference.CONNECTION_RESTORED);void 0');
    assert.ok(await page('!media.active && !local.size && !interrupted'));
    await tap('shareClose');
    await tap('exit');
    await wait(()=>!view(),'exit');
    assert.ok(!scenario.leaked);
    console.log('MEDIA_RECOVERY_OK');
};
