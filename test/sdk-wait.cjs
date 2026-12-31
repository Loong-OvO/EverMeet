const assert = require('node:assert/strict');
const {setTimeout:delay} = require('node:timers/promises');

module.exports = async function verify({win,view,js,page,click,key,wait,shot,size,scenario}) {
    const waiting = ()=>wait(async()=>view() && !view().isLoading() &&
        await page("typeof waiting !== 'undefined' && waiting && !$('pending').hidden"),'owner wait');
    const ready = ()=>wait(async()=>view() && !view().isLoading() &&
        await page("typeof joined !== 'undefined' && joined"),'guest admission');
    const closed = ()=>wait(async()=>!view() && await js("!$('connecting').open"),'view destroyed');
    const guests = ()=>page("!local.size && !$('clock').textContent && !conference.getLocalTracks().length");
    scenario.blocked = true;
    assert.equal(scenario.attempts.length,0);
    await click('joinNow');
    await waiting();
    const first = view();
    assert.ok(await guests());
    assert.ok(await page("document.activeElement === $('cancelWait') && $('audio').disabled && $('video').disabled"));
    assert.ok(await page("client.device('audio',true).then(allowed=>!allowed)"));
    await shot('11-wait-wide');
    await size(400,490);
    await shot('11-wait-small');
    // Race a late SDK event in the same turn as cancellation.
    await page(`$('cancelWait').addEventListener('click',()=>{
        conference.eventEmitter.emit(sdk.events.conference.CONFERENCE_JOINED);
    },{once:true})`);
    await click('cancelWait',first);
    await closed();
    assert.ok(first.isDestroyed());
    assert.ok(!scenario.states.some(e=>e.stage==='joined'));
    assert.ok(await js("$('name').value==='小禾' && $('joinGuest').ariaPressed==='true'"));
    await js("$('url').value='https://meet.invalid/Second'");
    scenario.attempts.length = 0;
    await click('joinNow');
    await waiting();
    const active = view();
    const until = scenario.attempts[0]+46200;
    await delay(Math.max(0,until-Date.now()));
    assert.ok(await page("!document.querySelector('.meeting-notice')"));
    assert.ok(active === view() && await guests() && !scenario.joined);
    assert.ok(scenario.attempts.length >= 6 && scenario.attempts.length <= 10);
    for (let i=1;i<scenario.attempts.length;i++) assert.ok(scenario.attempts[i]-scenario.attempts[i-1]>=4900);
    scenario.blocked = false;
    await ready();
    assert.equal(scenario.joined,1);
    assert.ok(await page("!waiting && !local.size && $('room').textContent==='Second'"));
    await shot('12-auto-joined');
    console.log('WAIT_OVER_45S_OK',scenario.attempts.length);
    await click('exit',active);
    await closed();

    for (const [reason,code] of [['MEMBERS_ONLY_ERROR','LOBBY'],['PASSWORD_REQUIRED','PASSWORD'],
        ['NOT_ALLOWED_ERROR','DENIED'],['CONNECTION_ERROR','JOIN']]) {
        scenario.blocked = true;
        await click('joinNow');
        await waiting();
        await page('conference.eventEmitter.emit(sdk.events.conference.CONFERENCE_FAILED,sdk.errors.conference.'+reason+',"private-test-marker");void 0');
        await closed();
        const message = await js("$('problem').textContent");
        assert.ok(message.endsWith(code) && !message.includes('private-test-marker'));
        if (code === 'LOBBY') await shot('13-lobby');
    }
    scenario.networkError = true;
    await click('joinNow');
    await closed();
    assert.ok(await js("$('problem').textContent.endsWith('CONNECT')"));
    scenario.networkError = false;
    console.log('WAIT_ERROR_ROUTES_OK');
    await click('joinNow');
    await waiting();
    await key(view(),'Escape');
    await closed();
    await click('joinNow');
    await waiting();
    const last = view();
    win.close();
    await wait(()=>last.isDestroyed(),'close during wait');
    assert.equal(scenario.joined,1);
    assert.equal(scenario.states.filter(e=>e.stage==='joined').length,1);
    console.log('WAIT_CANCEL_CLOSE_OK');
};
