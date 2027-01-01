const assert = require('node:assert/strict');
const {setTimeout:delay} = require('node:timers/promises');
const fs = require('node:fs');
const path = require('node:path');
const {captureApp} = require('./interaction.cjs');
let posts = 0, authorized = false;
const scenario = { captures:new Set(),grants:0,picks:0,guestJoins:0,states:[], wrongDomain:false, attempts:[], joined:0, blocked:false };

module.exports = async (win,view) => {
    const host = win.webContents;
    const output = process.env.EVERMEET_UI_SHOTS;
    require('electron').app.setPath('downloads',output);
    async function diagnostics(restart) {
        await click('debug');
        await wait(()=>js("!$('diagExport').disabled"),'diagnostics available');
        assert.ok(await js("$('diagRows').textContent.includes('FOCUS_AUTH')"));
        assert.equal(await js("getComputedStyle($('diagRows').firstElementChild).userSelect"),'none');
        await shot(restart ? 'diagnostics-restarted' : 'diagnostics-failure');
        await click('diagExport');
        const name = await js("$('diagStatus').textContent.split(' ').at(-1)");
        assert.ok(/^EverMeet-\d+\.jsonl$/.test(name));
        const report = fs.readFileSync(path.join(output,name),'utf8');
        assert.ok(!/UNKNOWN|private-test-marker|小禾|Study|meet[.]invalid|https?:|fixture|jwt|cookie|eyJ/i.test(report));
        const rows = report.trim().split('\n').slice(1).map(line=>JSON.parse(line));
        assert.ok(rows.some(r=>r.component==='console'&&r.message==='Meeting controls mounted'&&r.level==='debug'));
        for (const [stage,code] of [['认证回调','CALLBACK'],['认证回调','EXPIRED'],['XMPP 认证','AUTH'],['创建会议','FOCUS_AUTH']]) {
            assert.ok(rows.some(r=>r.code===code && r.stage===stage),code);
        }
        for (const code of ['PERMISSION','DEVICE','NETWORK','RESTORED',...(restart?['RESTORED']:[])]) {
            assert.ok(rows.some(r=>r.code===code),code);
        }
        await click('diagClose');
        console.log(restart ? 'DIAG_RESTART_OK' : 'DIAG_EXPORT_OK');
    }
    const js = code => host.executeJavaScript(code,true);
    const page = code => view().executeJavaScript(code,true);
    const wait = async (test,label)=>{
        for (let i=0;i<80;i++) {
            if (await test()) return;
            await delay(100);
        }
        throw Error('timeout '+label);
    };
    const click = async (id,wc=host) => {
        wc.focus();
        if (wc!==host && await wc.executeJavaScript("!!document.querySelector('nav.idle')")) {
            wc.sendInputEvent({type:'mouseMove',x:10,y:10});
            await delay(220);
        }
        const [x,y] = await wc.executeJavaScript(`(async()=>{
            const button = document.getElementById('${id}');
            if (!button || button.disabled) return [-1,-1];
            button.scrollIntoView({block:'nearest'});
            await new Promise(resolve=>requestAnimationFrame(resolve));
            const b = button.getBoundingClientRect();
            const x = Math.floor(b.x+b.width/2), y = Math.floor(b.y+b.height/2);
            return button.contains(document.elementFromPoint(x,y)) ? [x,y] : [-1,-1];
        })()`);
        assert.ok(x>0 && y>0,'not clickable '+id);
        for (const type of ['mouseMove','mouseDown','mouseUp']) wc.sendInputEvent({type,x,y,button:'left',clickCount:1});
        await delay(240);
    };
    const key = async (wc,value)=>{
        wc.focus();
        if (wc!==host && await wc.executeJavaScript("!!document.querySelector('nav.idle')")) {
            wc.sendInputEvent({type:'mouseMove',x:10,y:10});
            await delay(220);
        }
        for (const type of ['keyDown','keyUp']) wc.sendInputEvent({type,keyCode:value});
        await delay(250);
    };
    const size = async (w,h)=>{win.setContentSize(w,h); await delay(300);};
    const shot = async (name,source)=>{
        await delay(220);
        const image = source ? await source.capturePage() : await captureApp(win);
        fs.writeFileSync(path.join(process.env.EVERMEET_UI_SHOTS,name+'.png'),image.toPNG());
    };
    await size(1080,760);
    await js("document.querySelector('#status').textContent='离线模拟'");
    await click('url');
    await host.insertText('https://meet.invalid:443/Study');
    await click('name');
    await host.insertText('小禾');
    if (process.argv.includes('--step=selection')) return require('./sdk-selection.cjs')({win,host,view,js,page,wait,click,shot,scenario});
    if (process.argv.some(v=>['--step=promote','--step=cookies','--step=cleared'].includes(v))) {
        return require('./sdk-promote.cjs')({win,host,view,js,page,wait,click,key,shot,size,scenario});
    }
    if (process.argv.includes('--step=moderation')) return require('./sdk-moderation.cjs')({view,page,js,wait,click,key,shot,size,scenario});
    if (process.argv.includes('--step=reconnect')) return require('./sdk-reconnect.cjs')({view,page,js,wait,click,key,shot,size,scenario});
    if (process.argv.includes('--step=chat')) return require('./sdk-chat.cjs')({host,view,page,js,wait,click,key,shot,size,scenario});
    if (process.argv.includes("--step=bar")) return require("./sdk-native-bar.cjs")({win,view,page,js,click,wait,size,key,output,scenario,shot});
    if (process.argv.includes("--step=media") || process.argv.includes("--step=recovery") || process.argv.includes("--step=pw")) return require("./sdk-share.cjs")({win,host,view,js,page,wait,click,key,shot,size,scenario});
    if (process.argv.includes('--step=wait')) {
        return require('./sdk-wait.cjs')({win,view,js,page,click,key,wait,shot,size,scenario});
    }
    if (process.argv.includes('--step=restart')) {
        await diagnostics(true);
        await click('joinNow');
        await wait(async()=>view() && !view().isLoading() && await page("typeof joined !== 'undefined' && joined"),'trust after restart');
        assert.ok(await page('!local.size && conference.isJoined()'));
        await click('exit',view());
        await wait(()=>!view(),'restart release');
        console.log('RESTART_TRUST_OK');
        return;
    }
    await shot('01-home');
    await click('homeSettings');
    await shot('settings-wide');
    await click('qualityPage');
    await shot('sound-home');
    await js("$('audioPreset').focus()");
    await key(host,'End');
    await wait(()=>js("!$('customAudio').hidden"),'home sound preset');
    await click('homeResetSound');
    assert.equal(await js("$('audioPreset').value"),'auto');
    await click('soundBack');
    await click('category');
    await host.insertText('lnguage');
    await shot('settings-search');
    await wait(()=>js("document.querySelectorAll('#homeDevices li').length===1"),'search');
    await key(host,'Down');
    await key(host,'Enter');
    await wait(()=>js("!!$('language')"),'language');
    await js("$('language').focus()");
    await key(host,'End');
    await key(host,'Enter');
    await wait(()=>js("document.documentElement.lang==='en'"),'english');
    await shot('settings-language');
    assert.ok(await js("$('origin').textContent.startsWith('Joining ') && $('privacyInfo').textContent.includes('Trusted sites')"));
    await js("meeting.preference('layout','single')");
    await click('resetView');
    await click('confirmViewReset');
    await wait(()=>js("meeting.preference().then(p=>p.language==='en' && p.layout==='grid')"),'display-only reset');
    await js("$('language').focus()");
    await key(host,'Home');
    await key(host,'Enter');
    await wait(()=>js("document.documentElement.lang==='zh-CN'"),'chinese');
    await click('settingsDone');
    await click('homeSettings');
    await wait(()=>js("document.querySelector('.settingsPage h3').textContent==='音频与视频'"),'home default');
    await shot('home-reopened');
    await click('settingsDone');
    assert.ok(await js("!$('homeDevices').open && !streams.audio && !streams.video"));
    console.log('HOME_SETTINGS_OK');
    assert.ok(await js("navigator.mediaDevices.getUserMedia({video:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return false},()=>true)"));
    await click('prepare');
    await click('micTest');
    await click('camTest');
    await wait(()=>js("!!streams.audio && !!streams.video && $('preview').videoWidth>0 && $('audioinput').options.length>1"),'preview');
    await js("window.previewAudio=streams.audio.getTracks()[0];$('audioinput').focus()");
    await key(host,'End');
    await wait(()=>js("previewAudio.readyState==='ended' && !!streams.audio"),'preview switch');
    await js("window.previews=[...streams.audio.getTracks(),...streams.video.getTracks()];void 0");
    await shot('01-preview');
    await click('joinNow');
    assert.ok(await js("previews.every(t=>t.readyState==='ended')"));
    console.log('PREVIEW_RELEASE_OK');
    await shot('02-trust');
    assert.equal(await js("$('trustSite').textContent"),'https://meet.invalid');
    await click('deny');
    await shot('03-denied');
    assert.ok(!view() && !posts);
    await click('joinNow');
    await key(host,'Escape');
    assert.ok(!view() && !posts);
    await size(400,490);
    await click('classic');
    await click('joinNow');
    assert.ok(await js("$('trust').open"));
    await click('trustClose');
    await click('joinGuest');
    const selectedMic = await js("$('audioinput').selectedOptions[0].text");
    await click('joinNow');
    await shot('04-trust-narrow');
    await click('trustNow');
    await wait(()=>posts,'real JitsiConnection BOSH');
    console.log('REAL_SDK_BOSH_OK');
    const connected = ()=>wait(async()=>view() && !view().isLoading() && await page("typeof joined !== 'undefined' && joined"),'SDK joined');
    await connected();
    assert.equal(await page("conference.isJoined() && conference.getLocalTracks().length === 0"),true);
    assert.equal(await page('typeof require + typeof meeting'),'undefinedundefined');
    assert.ok(await page('navigator.mediaDevices.getUserMedia({audio:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return false},()=>true)'));
    assert.ok(await page('navigator.mediaDevices.getDisplayMedia({video:true}).then(()=>false,()=>true)'));
    console.log('UNREQUESTED_CAPTURE_DENIED');
    await click('audio',view());
    await click('video',view());
    await delay(600);
    const awaitPage = expr=>wait(()=>page(expr),expr);
    await awaitPage("local.size===2 && conference.getLocalTracks().length===2");
    assert.equal(await page("local.get('audio').source.label"),selectedMic);
    console.log('SDK_TRACKS_OK');
    await shot('05-tracks');
    await click('settings',view());
    const devicesPage="document.querySelector('.settingsPage h3').textContent==='音频与视频'";
    assert.ok(await page(devicesPage));
    await shot('06-settings');
    await page("document.querySelector('#devices .settingsPage .route').id='showCategories';void 0");
    await click('showCategories',view());
    await page("document.querySelector('#devices li:last-child').id='aboutChoice';void 0");
    await click('aboutChoice',view());
    assert.ok(await page("document.querySelector('.settingsPage h3').textContent==='诊断与关于'"));
    await click('openDiagnostics',view());
    await wait(()=>js("$('diagnostics').open && $('diagToggle').checked"),'settings diagnostics');
    await shot('diagnostics-setting');
    await click('diagClose');
    assert.ok(await page("joined && local.size===2 && $('devices').open"));
    await click('dismiss',view());
    await size(1024,720);
    const inbound = await page('('+require('./sdk-media.cjs').toString()+')()');
    assert.ok(inbound.audioBytes > 0 && inbound.videoBytes > 0);
    console.log('REAL_WEBRTC_OK',inbound);
    await shot('07-received');
    await page("window.originalTiles=[...document.querySelectorAll('#tiles video')];window.originalRoom=conference;void 0");
    for (const layout of ['speaker','single','grid']) {
        await key(view(),'W');
        assert.ok(await page("$('layout-grid').getBoundingClientRect().top>$('layout').getBoundingClientRect().bottom"));
        await click('layout-'+layout,view());
        assert.equal(await page("$('tiles').dataset.layout"),layout);
        await shot('layout-'+layout);
    }
    const focusTile=async()=>{
        const [x,y]=await page("(()=>{const r=tiles.get('remote').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()");
        for(const clickCount of [1,2])for(const type of ['mouseDown','mouseUp'])view().sendInputEvent({type,x,y,button:'left',clickCount});
        await delay(200);
    };
    await focusTile();
    assert.ok(await page("$('tiles').dataset.layout==='speaker' && tiles.get('remote').classList.contains('lead')"));
    await focusTile();
    assert.equal(await page("$('tiles').dataset.layout"),'grid');
    await key(view(),'P');
    assert.ok(await page("$('mixer').open"));
    await page("document.querySelector('#sendVoice button').id='muteSend'");
    await click('muteSend',view());
    assert.equal(await page("$('sendVoice').querySelector('input').value"),'0');
    await click('muteSend',view());
    assert.equal(await page("$('sendVoice').querySelector('input').value"),'100');
    await wait(()=>page("!!document.querySelector('.trackDetails')"),'mapped incoming samples');
    await page("document.querySelector('.trackDetails').id='incoming'");
    await click('incoming',view());
    await wait(()=>page("document.querySelectorAll('.trackRow').length===2 && /[1-9]\\d* kbps/.test($('mixRows').textContent)"),'measured inbound');
    await shot('people');
    assert.ok(await page("!$('memberFloat') && !!$('compactMembers')"));
    await key(view(),'Escape');
    assert.ok(await page("!$('mixer').open && originalRoom===conference && originalTiles.length===2 && originalTiles.every(t=>t.isConnected&&t.srcObject.active)"));
    console.log('LAYOUT_STABLE_OK');
    await click('overview',view());
    assert.ok(await page("$('barPopup').textContent.includes('https://meet.invalid/Study')"));
    await shot('meeting');
    await click('duration',view());
    assert.ok(await page("$('barPopup').textContent.includes('全会时长') && $('barPopup').textContent.includes('未知')"));
    await shot('duration');
    await click('network',view());
    await wait(()=>page("/[1-9]\\d* kbps/.test($('networkStats').textContent)"),'measured network');
    await shot('network');
    await key(view(),'Escape');
    await size(400,490);
    await shot('07-received-narrow');
    await click('network',view());
    await shot('narrow-network');
    await key(view(),'Escape');
    assert.ok(await page("document.activeElement===$('network')&&!$('barPopup')"));
    await click('layout',view());
    await shot('narrow-layout');
    await click('layout-top',view());
    assert.ok(await page("document.querySelector('#tiles .lead').getBoundingClientRect().top>document.querySelector('#tiles section:not(.lead)').getBoundingClientRect().top"));
    await click('layout',view());
    await click('layout-grid',view());
    async function hoverBar(){
        const [x,y]=await page("(()=>{const r=$('exit').getBoundingClientRect();return [Math.round(r.x+5),Math.round(r.y+8)]})()");
        view().sendInputEvent({type:'mouseMove',x,y});
        await wait(()=>page("getComputedStyle($('pin')).pointerEvents==='auto'"),'dock corner');
    }
    await hoverBar();
    await click('pin',view());
    assert.ok(await page("$('tiles').getBoundingClientRect().bottom <= bar.getBoundingClientRect().top"));
    await shot('07-pinned');
    await hoverBar();
    await click('pin',view());
    await require('./sdk-orientation.cjs')({page,view,size,wait,shot});
    await page('endLoop()');
    assert.equal(await page('remote.size'),0);
    await click('settings',view());
    await wait(()=>page(devicesPage),'meeting default');
    console.log('DEVICE_COUNTS',await page("[$('audioinput').options.length,$('videoinput').options.length]"));
    for (const kind of ['audio','video']) {
        const hasSecond = await page("$('"+kind+"input').options.length > 1");
        assert.ok(hasSecond,'fake device missing');
        await page("window.previous=local.get('"+kind+"').track.getTrack();$('"+kind+"input').focus()");
        await key(view(),await page("$('"+kind+"input').selectedIndex > 0") ? 'Home' : 'End');
        await awaitPage("previous.readyState==='ended' && local.has('"+kind+"')");
        assert.ok(await page("!$('"+kind+"input').value || local.get('"+kind+"').source.getSettings().deviceId === $('"+kind+"input').value"));
        console.log('SWITCH_OK',kind);
    }
    await click('dismiss',view());
    await click('video',view());
    await awaitPage("!local.has('video')");
    await page("window.gum=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);window.tries=0;navigator.mediaDevices.getUserMedia=async()=>{tries++;throw new DOMException('','NotReadableError')};void 0");
    await click('video',view());
    await awaitPage("document.querySelector('.meeting-notices').textContent.includes('摄像头不可用')");
    await shot('08-unavailable');
    assert.equal(await page("local.has('audio') && !local.has('video') && tries===1"),true);
    await page("navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('','NotAllowedError')};void 0");
    await click('video',view());
    await awaitPage("document.querySelector('.meeting-notices').textContent.includes('未获授权')");
    await shot('notice-permission');
    assert.ok(scenario.states.some(e=>e.stage==='media' && e.code==='PERMISSION'));
    await page('navigator.mediaDevices.getUserMedia=window.gum;void 0');
    await click('video',view());
    await awaitPage("local.has('video')");
    await page("window.lost=local.get('audio').source;lost.stop();lost.dispatchEvent(new Event('ended'))");
    await awaitPage("!local.has('audio') && local.has('video')");
    await click('audio',view());
    await awaitPage("local.size===2");
    assert.ok(await page("testSources.every(t=>t.readyState==='ended')"));
    console.log('MUTE_REVOKE_RETRY_OK');
    await wait(()=>page("!document.querySelector('.meeting-notice')"),'dismiss after device retry');
    await require('./sdk-notices.cjs').verify({win,page,wait,shot,size,scenario});
    await size(1024,720);
    const first = view();
    await click('exit',view());
    await wait(()=>!view() && first.isDestroyed(),'guest release');
    await shot('08-left');
    await require('./sdk-login.cjs').verify({click,wait,key,shot,host,view,js,connected,scenario,diagnostics});
    assert.ok(authorized && !scenario.wrongDomain);
    assert.ok(await page("connection.token && connection.token === connection.xmpp.token && !connection.token.includes('.')"));
    for (const code of ['CALLBACK','LOGIN_DENIED','EXPIRED','FOCUS_AUTH','AUTH']) {
        assert.ok(scenario.states.some(e=>e.code===code));
    }
    assert.deepEqual(scenario.states.filter(e=>e.component!=='console' && e.stage!=='engine').slice(-9).map(e=>e.stage),['config','login','callback','sdk','connect','xmpp','room','join','joined']);
    console.log('HOST_DOMAIN_BOSH_FOCUS_OK');
    assert.equal(await page("location.search || localStorage.getItem('jwt')"),null);
    console.log('SDK_LOGIN_OK');
    await click('audio',view());
    await awaitPage("local.has('audio')");
    const prior = view();
    await page('conference.eventEmitter.emit(sdk.events.conference.CONNECTION_INTERRUPTED);void 0');
    await wait(()=>page("!local.size && !!interrupted"),'interrupted media release');
    await delay(5300);
    assert.ok(view()===prior && await page("joined && !$('recovery').hidden && !local.size"));
    await shot('waiting-recovery');
    await size(400,490);
    await shot('waiting-recovery-narrow');
    await size(1024,720);
    await page('conference.eventEmitter.emit(sdk.events.conference.CONNECTION_RESTORED);void 0');
    assert.ok(await page("!interrupted && !$('audio').disabled && !local.size"));
    await page("conference.eventEmitter.emit(sdk.events.conference.CONFERENCE_FAILED,sdk.errors.conference.ICE_FAILED);void 0");
    await wait(()=>page("detached && !$('recovery').hidden"),'disconnected');
    await click('leaveCall',prior);
    await wait(()=>!view() && prior.isDestroyed(),'disconnect release');
    await click('joinGuest');
    const before = posts;
    for (const dest of ['sub.meet.invalid','meet.invalid:444','other.invalid']) {
        await js("$('url').value='https://"+dest+"/Study'");
        await click('joinNow');
        assert.ok(await js("$('trust').open"));
        await click('deny');
    }
    assert.equal(posts,before);
    await js("$('url').value='https://meet.invalid/NextRoom'");
    await click('joinNow');
    await connected();
    assert.ok(await page("conference.isJoined() && local.size===0"));
    await click('exit',view());
    await wait(()=>!view(),'second room');
    await click('privacy');
    await shot('10-sites');
    await js("$('trusted').querySelector('button').id='removeTrust'");
    await click('removeTrust');
    await wait(()=>js("!$('trusted').querySelector('button')"),'trust removed');
    await click('dismiss');
    await click('joinNow');
    assert.ok(await js("$('trust').open"));
    await click('trustNow');
    await connected();
    console.log('ORIGIN_AND_REVOKE_OK');
    await click('video',view());
    await awaitPage("local.has('video')");
    const last = view();
    win.close();
    await wait(()=>last.isDestroyed(),'window close');
    console.log('WINDOW_RELEASE_OK');
};
module.exports.fixture = {
    capture:{...require('electron'),...require('./canvas-display.cjs')(capture=>{
        scenario.grants++;
        scenario.captures.add(capture);
        capture.once('closed',()=>scenario.captures.delete(capture));
    },()=>{ scenario.picks++; return scenario.cancel ? 0 : 1; },()=>scenario.displayError,
        require('../app/capture/display.cjs').systemPicker(),process.argv.includes('--step=recovery') || process.argv.includes('--step=bar'))},
    info:()=>({available:true,scope:'离线模拟，已排除会议回放'}),
    guestPost:async(url,signal,body)=>{
        if (!body.toString().includes(' sid=')) scenario.guestJoins++;
        if (url.searchParams.has('token') || / token="/.test(body.toString())) {
            scenario.leaked = true;
            throw Error('unexpected credential');
        }
        const reply=()=>require('./sdk-bosh.cjs')(body,signal,{guest:true,route:scenario.route});
        return scenario.guestRequest ? scenario.guestRequest(body,signal,reply) : reply();
    },
    pcm({send,error,trace}) {
        if(scenario.nativeDelay){
            trace('HELPER_STARTED');
            const timeout=setTimeout(()=>{
                trace('NATIVE_ERROR','WASAPI ACTIVATION HRESULT=0x88890008');
                error('模拟音频初始化失败');
            },scenario.nativeDelay);
            return ()=>clearTimeout(timeout);
        }
        scenario.lose = error;
        scenario.capturing = true;
        let n = 0;
        const timer = setInterval(()=>{
            const buffer = new Int16Array(1920);
            for (let i=0;i<960;i++,n++) {
                buffer[2*i] = 6000*Math.sin(n*2*Math.PI*500/48000);
                buffer[2*i+1] = 6000*Math.sin(n*2*Math.PI*1000/48000);
            }
            send(buffer);
        },20);
        return ()=>{ scenario.capturing = false; clearInterval(timer); };
    },
    Native:require('./sdk-notices.cjs').Native,
    observe:event=>scenario.states.push(event),
    login:require('./sdk-login.cjs').fixture,
    config:"anonymousdomain: 'guest.meet.invalid',\ndomain: 'meet.invalid',\nmuc: 'conference.meet.invalid',",
    post:async (url,signal,body)=>{
        posts++;
        // A room can have two concurrent BOSH requests. Fail just one,
        // then require a successful reply for that request's own RID.
        const rid = body.toString().match(/\brid=['"](\d+)['"]/)?.[1];
        if (scenario.dropNextPost) {
            scenario.dropNextPost = false;
            scenario.failedRid = rid;
            throw Error('private-test-marker');
        }
        if (scenario.holdPost) await scenario.holdPost(body);
        if (scenario.networkError) throw Error('private-test-marker');
        const token = url.searchParams.get('token');
        const expected = token ? 'meet.invalid' : 'guest.meet.invalid';
        const xml = body.toString();
        if (!xml.includes(' sid=') && !xml.includes('to="'+expected+'"')) scenario.wrongDomain = true;
        const reply = await require('./sdk-bosh.cjs')(body,signal,{
            created:scenario.created,route:scenario.route,authRejected:scenario.authRejected, moderator:token && scenario.moderator,
            block(iq) {
                scenario.attempts.push(Date.now());
                const attr = iq.match(/ token="([^"]+)"/)?.[1];
                if (token) {
                    authorized = require('./sdk-login.cjs').matches(token) && attr === token;
                    return !authorized || (scenario.blocked && !scenario.admitHost);
                }
                return !!attr || scenario.blocked;
            },
            presence() { scenario.joined++; }
        });
        if (rid && rid===scenario.failedRid && !signal.aborted) scenario.recoveredPost = true;
        return reply;
    }
};
