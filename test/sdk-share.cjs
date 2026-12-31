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
    await click('joinNow');
    if (await js("$('trust').open")) await click('trustNow');
    await wait(async()=>view() && !view().isLoading() && await page("typeof joined!=='undefined' && joined"),'meeting');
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
    console.log('BIND_OK');
    await tap('shareClose');
    await size(1024,720);
    await tap('mixButton');
    await shot('mix');
    await tap('mixClose');
    const streams = page('('+require('./sdk-streams.cjs').toString()+')()');
    await new Promise(resolve=>setTimeout(resolve,1600));
    await shot('rtp');
    await tap('shareButton');
    await shot('statistics');
    const rows = await streams;
    console.log('RTP_DELTAS',JSON.stringify(rows));
    assert.equal(rows.cap,128000);
    assert.ok(rows.live.screen[2]>0 && rows.hidden.screen[1]===0 && rows.hidden.screen[2]===0 && rows.restored.screen[2]>0);
    assert.ok(rows.live.voice[2]>0 && rows.hidden.voice[2]<rows.live.voice[2]/10 && rows.restored.voice[2]>0);
    assert.ok(rows.live.system[2]>0 && rows.hidden.system[2]>0 && rows.restored.system[2]<rows.live.system[2]/10);
    assert.ok(await page('media.active && !aux.isP2PEnabled()'));
    scenario.lose('隔离失效');
    await wait(()=>page("!media.active && local.has('audio') && !aux.getLocalTracks().length"),'isolation');
    await shot('lost');
    console.log('REVOKED_OK');
};
