const assert = require('node:assert/strict');
const {setTimeout:delay} = require('node:timers/promises');
const {current} = require('./sdk-login.cjs');
const {withLogin,clearLogin} = require('../app/sdk/auth-session.cjs');

module.exports = async function({win,host,view,js,page,wait,click,key,shot,size,scenario}) {
    const origin = 'https://meet.invalid';
    const idp = 'https://login.invalid';
    const stored = async session=>session.cookies.get({url:idp});
    const check = async (origin,expected)=>{
        await withLogin(origin,new AbortController().signal,async session=>{
            const cookies = await stored(session);
            assert.ok(cookies.length === expected && cookies.every(c=>!c.session && c.name==='remember'));
        });
    };
    const login = async(id,wc)=>{
        await click(id,wc);
        await wait(()=>current()?.isVisible() && !current().webContents.isLoading() &&
            current().webContents.getURL().startsWith(idp),'login ready');
        current().setContentSize(500,600);
        await wait(()=>current().webContents.executeJavaScript("innerWidth>100 && !!document.querySelector('#ok')"),'login layout');
        return current().webContents;
    };
    const cancel = async wc=>{
        await key(wc,'Escape');
        await wait(()=>wc.isDestroyed(),'cancel login');
    };
    const closed = ()=>wait(async()=>!view() && await js("!$('connecting').open"),'release');
    const connected = prior=>wait(async()=>view() && view() !== prior && !view().isLoading()
        && await page("typeof joined !== 'undefined' && joined && !staged"),'active role');
    const resume = ()=>wait(()=>page('!attempting && !closed'),'retry available');
    if (!process.argv.includes('--step=promote')) {
        const reuse = process.argv.includes('--step=cookies');
        await click('host');
        const wc = await login('joinNow',host);
        const cookies = await stored(wc.session);
        assert.ok(cookies.length === Number(reuse));
        assert.ok(await wc.executeJavaScript("document.cookie.includes('remember=')") === reuse);
        if (reuse) assert.ok(cookies[0].name === 'remember' && !cookies[0].session);
        assert.ok(await wc.executeJavaScript("!localStorage.length && !sessionStorage.length"));
        await cancel(wc);
        await closed();
        if (reuse) {
            await size(400,490);
            await click('privacy');
            await js("$('trusted').querySelector('button.plain').id='erase'");
            await shot('site');
            await click('erase');
            await wait(()=>js("$('siteResult').textContent.includes('已清除')"),'clear');
            await shot('cleared');
            await click('dismiss');
            await check(origin,0);
            await check(origin+':444',1);
            await clearLogin(origin+':444');
        } else {
            // Trusted home requests revocation while an authorization is live.
            const stale = await login('joinNow',host);
            await stale.executeJavaScript('document.cookie="remember=sample;max-age=3600;Secure";void 0');
            await js("window.meeting.sites('https://meet.invalid')");
            await wait(()=>stale.isDestroyed(),'revocation cancelled login');
            await closed();
            await wait(()=>js("$('siteResult').textContent.includes('已撤销')"),'revoke completed');
            await check(origin,0);
            await click('joinNow');
            assert.ok(await js("$('trust').open"));
            await click('deny');
            console.log('REVOKE_IN_FLIGHT_OK');
        }
        console.log(reuse?'RESTART_COOKIE_ONLY_OK':'RESTART_CLEARED_OK');
        return;
    }
    scenario.blocked = true;
    await click('joinNow');
    if (await js("$('trust').open")) await click('trustNow');
    await wait(async()=>view() && !view().isLoading() && await page("typeof waiting!=='undefined' && waiting"),'waiting');
    const guest = view();
    await size(400,490);
    await shot('waiting');
    const popup = await login('waitLogin',guest);
    const tries = scenario.attempts.length;
    await page("$('waitLogin').click()");
    await delay(5200);
    assert.ok(current().webContents===popup && scenario.attempts.length===tries);
    await cancel(popup);
    await resume();
    await wait(()=>scenario.attempts.length>tries,'guest retry');
    await click('denied',await login('waitLogin',guest));
    await resume();
    assert.ok(await page("waiting && !local.size && $('loginResult').textContent.includes('LOGIN_DENIED')"));
    await shot('wait-failure');
    scenario.admitHost = true;
    scenario.moderator = true;
    await click('ok',await login('waitLogin',guest));
    await connected(guest);
    assert.ok(guest.isDestroyed() && await page("conference.isModerator() && !local.size && $('tryHost').hidden"));
    await shot('moderator');
    await click('exit',view());
    await closed();
    console.log('WAIT_LOGIN_OK');

    scenario.blocked = scenario.moderator = false;
    await click('joinNow');
    await connected();
    const old = view();
    await wait(()=>page("!$('tryHost').hidden"),'member login available');
    assert.ok(await page("!$('tryHost').innerText.trim() && $('tryHost').title==='尝试主持人登录' && $('tryHost').ariaLabel===$('tryHost').title && !!$('tryHost').querySelector('svg')"));
    await shot('member-small');
    await size(1024,720);
    await shot('member');
    await page(`window.roster = conference.getParticipants;
        window.peer = {getRole:()=>window.roleValue,isModerator:()=>roleValue==='moderator',isHidden:()=>false};
        window.change = role=>{window.roleValue = role;conference.getParticipants=()=>role?[peer]:[];
            conference.eventEmitter.emit(sdk.events.conference.USER_ROLE_CHANGED,'remote',role)};
        change('unknown')`);
    assert.ok(await page("$('tryHost').hidden"));
    await page("change('moderator')");
    assert.ok(await page("$('tryHost').hidden"));
    await page("change('participant')");
    assert.ok(await page("!$('tryHost').hidden"));
    const clearing = await login('tryHost',old);
    await js("window.meeting.sites('https://meet.invalid','clear')");
    await wait(()=>clearing.isDestroyed(),'clear cancelled request');
    await resume();
    await wait(()=>js("$('siteResult').textContent.includes('已清除')"),'login cleared');
    assert.ok(view()===old && await page("joined"));
    const race = await login('tryHost',old);
    await page("change('moderator')");
    await wait(()=>race.isDestroyed(),'moderator won');
    await resume();
    await page("conference.getParticipants=roster;conference.eventEmitter.emit(sdk.events.conference.USER_LEFT,'remote',peer);void 0");
    await wait(()=>page("!$('tryHost').hidden"),'host left');
    await click('audio',old);
    await wait(()=>page("local.has('audio') && !busy.size"),'audio on');
    await page("window.mic=local.get('audio').track.getTrack(); $('videoinput').selectedIndex=1;void 0");
    const camera = await page("$('videoinput').selectedOptions[0].text");
    await cancel(await login('tryHost',old));
    await resume();
    scenario.authRejected = true;
    await click('ok',await login('tryHost',old));
    await resume();
    scenario.authRejected = false;
    assert.ok(old===view() && await page("joined && mic.readyState==='live' && $('loginResult').textContent.includes('AUTH')"));
    await shot('join-failed');
    const next = await login('tryHost',old);
    await next.executeJavaScript(`document.cookie="remember=sample;max-age=3600;Secure;SameSite=Lax";
        document.cookie="temporary=sample;Secure";
        document.cookie="expired=sample;max-age=0;Secure";
        localStorage.setItem('test','offline');void 0`);
    assert.ok((await stored(next.session)).length === 2);
    assert.ok(!(await stored(old.session)).length && !(await stored(host.session)).length);
    await click('ok',next);
    await connected(old);
    assert.ok(old.isDestroyed() && await page("!local.size && !conference.isModerator() && $('self').textContent.includes('小禾')"));
    await wait(()=>page("$('videoinput').selectedOptions[0]?.text").then(v=>v===camera),'selection retained');
    await shot('new-role');
    console.log('MEMBER_LOGIN_RACE_OK');
    await click('exit',view());
    await closed();
    for (const other of [origin+':444','https://sub.meet.invalid','https://other.invalid']) await check(other,0);
    await withLogin(origin+':444',new AbortController().signal,auth=>
        auth.cookies.set({url:idp,name:'remember',value:'sample',secure:true,expirationDate:Date.now()/1000+3600}));
    console.log('ORIGIN_COOKIE_OK');
    // Closing the parent must invalidate both the old meeting and a pending
    // authentication, without carrying either over to the next process.
    await click('joinNow');
    await connected();
    const incumbent = view();
    const finalLogin = await login('tryHost',incumbent);
    win.close();
    await wait(()=>incumbent.isDestroyed() && finalLogin.isDestroyed(),'close during login');
    await withLogin(origin,new AbortController().signal,async auth=>{
        const cookies = await stored(auth);
        assert.ok(cookies.length === 2 && cookies.some(c=>c.session));
    });
    console.log('LOGIN_CLOSE_OK');
};
