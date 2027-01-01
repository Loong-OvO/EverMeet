const assert = require('node:assert/strict');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');

// Synthetic state is confined to the offline test. This exercises the
// snapshot -> host -> title and popup path without a signalling server.
const sample = {
    phase:'joined', series:1, startedAtMs:new Date(2026,11,31,14,20,0).getTime(), meetingMs:1412000,
    joinedMs:1120000, sharingMs:0, participantCount:4, isModerator:false,
    network:{status:'live',type:'wifi',path:'JVB',rttMs:32,upBps:160000,
        downBps:2350000,availableUpBps:3800000,availableDownBps:null,sentBytes:12800000,receivedBytes:78500000}
};
module.exports = async ({win,source,readGuest,js,wait,key,resize,capture,directory}) => {
    const host = win.webContents;
    const native = process.env.PLUS_VIRTUAL_X11 === 'yes';
    const xid = String(win.getNativeWindowHandle().readUInt32LE());
    const {execFileSync} = require('node:child_process');
    const pointer = path.join(process.env.HOME || '', 'pointer');
    const input = (...args) => execFileSync(pointer,args.map(String),{timeout:3000});
    if (native) {
        assert.equal(process.env.DISPLAY,':173');
        assert.equal(process.env.WAYLAND_DISPLAY,'wayland-0');
        assert.ok(process.env.HOME.startsWith(path.resolve(__dirname,'../out/desktop-')));
        assert.equal(process.env.XDG_RUNTIME_DIR,path.join(process.env.HOME,'run'));
        assert.equal(execFileSync('xdotool',['getwindowname',xid]).toString().trim(),'EverMeet');
    }
    async function shot(name) {
        if (!native) return capture(name);
        await delay(350);
        assert.ok(win.isVisible() && win.isFocused());
        // Read only our test window's XID, never the root or desktop.
        execFileSync('import',['-window',xid,path.join(directory,name+'.png')],{timeout:5000});
        console.log(name,win.getContentSize());
    }
    const views = () => win.contentView.children;
    const at = async (index,selector) => {
        const view = views()[index], wc = view?.webContents || host;
        const origin = view?.getBounds() || {x:0,y:0};
        if (view) assert.ok(view.getVisible(),selector+' hidden');
        const [x,y] = await wc.executeJavaScript(`(() => {
            const button = document.querySelector('${selector}');
            if (!button || button.disabled) return [-1,-1];
            const r = button.getBoundingClientRect();
            return button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
                ? [r.x+r.width/2,r.y+r.height/2] : [-1,-1];
        })()`);
        assert.ok(x > 0 && y > 0,selector);
        return [Math.round(origin.x+x*wc.getZoomFactor()),Math.round(origin.y+y*wc.getZoomFactor())];
    };
    async function tap(index,id) {
        await delay(100);
        const [x,y] = await at(index,'#'+id);
        if (native) {
            const pos = win.getContentBounds();
            input(x+pos.x,y+pos.y,'down','up');
        } else {
            const view = views()[index], wc = view?.webContents || host;
            const origin = view?.getBounds() || {x:0,y:0};
            wc.focus();
            for (const type of ['mouseMove','mouseDown','mouseUp']) {
                wc.sendInputEvent({type,x:x-origin.x,y:y-origin.y,button:'left',clickCount:1});
            }
        }
        await delay(280);
    }
    const top = id => tap(-1,id), tool = id => tap(1,id);
    async function move(x,y) {
        const bounds = win.getContentBounds();
        input(x+bounds.x,y+bounds.y);
        await delay(300);
    }
    const escape = async () => {
        if (!native) return key('Escape');
        input('key',1);
        await delay(250);
    };
    await js("document.querySelector('#url').value='https://meet.invalid/Study';document.querySelector('#name').value='小禾'");

    await shot('home');
    await top('classic');
    await top('joinNow');
    await top('trustNow');
    await wait("!!document.querySelector('#summary').offsetWidth");
    const [page,bar,pop] = views();
    const web = code => source().executeJavaScript(code,true);
    const detail = code => pop.webContents.executeJavaScript(code);
    const tools = code => bar.webContents.executeJavaScript(code);
    const shown = () => pop.getVisible();
    assert.equal(await js("document.querySelector('#duration').textContent"),'未开始');
    await shot('waiting');
    if (source().isLoading()) await require('node:events').once(source(),'did-finish-load');
    assert.equal(await web('typeof window.plusCall'),'function');
    if (process.argv.includes('--bars-rtc')) {
        assert.ok(native);
        return require('./bars-rtc.cjs')({win,source,readGuest,js,wait,web,top,tool,tap,shot,detail,views});
    }
    await web(`window.enter();
        document.querySelector('small').textContent='离线样例';
        const original=window.plusCall;
        window.sample=${JSON.stringify(sample)};
        window.plusCall=async (...args)=>{
            const result=await original(...args);
            return args[0]==='state'?{...result,meetingStats:window.sample}:result;
        };void 0`);
    await wait("document.querySelector('#duration').textContent==='00:23:32'");
    await shot('floating');
    assert.equal(await web("document.querySelector('#new-toolbox').getClientRects().length"),0);
    assert.equal(await web("typeof window.meeting"),'undefined');
    const bottom = () => page.getBounds().y+page.getBounds().height;
    assert.equal(bottom(),win.getContentSize()[1]);
    await top('info');
    assert.ok(shown());
    assert.match(await detail('document.body.innerText'),/https:\/\/meet.invalid\/Study/);
    assert.doesNotMatch(await detail('document.body.innerText'),/[?#]|displayName/);
    assert.match(await detail('document.body.innerText'),/在线连接（含共享）/);
    await shot('meeting');
    assert.equal(await detail("getComputedStyle(document.querySelector('#fields')).userSelect"),'none');
    await top('duration');
    assert.equal(await detail("document.querySelector('#heading').innerText"),'会议时长');
    await shot('duration');
    await top('network');
    assert.match(await detail('document.body.innerText'),/2.35 Mbps/);
    await shot('network');
    await tap(2,'dismiss');
    assert.ok(!shown());
    assert.equal(await web('pageClicks'),0);
    await top('info');
    await top('info');
    assert.ok(!shown());
    await top('duration');
    await escape();
    assert.ok(!shown());
    assert.equal(await js('document.activeElement.id'),'duration');
    await top('network');
    await tap(0,'name');
    assert.equal(await web('pageClicks'),1);
    assert.ok(!shown());
    await tool('pin');
    assert.equal(bottom(),bar.getBounds().y);
    await shot('pinned');
    await tool('pin');
    assert.equal(bottom(),win.getContentSize()[1]);
    await tool('mic');
    await tool('camera');
    await wait("document.querySelector('#mic').ariaPressed==='true' && document.querySelector('#camera').ariaPressed==='true'");
    for (const [id,target] of [['audioMenu','audioDevices'],['videoMenu','videoDevices']]) {
        await tool(id);
        await wait("document.getElementById('"+target+"').contains(document.activeElement)");
        await top('close');
    }
    await tool('settings');
    await wait("document.querySelectorAll('#devices select').length===3");
    await shot('settings');
    await top('close');
    await tool('share');
    assert.ok(await js("!document.querySelector('#sharePane').hidden"));
    await top('independent');
    await top('launch');
    await wait("!document.querySelector('#stopPrimary').hidden");
    await shot('sharing');
    await tool('stopPrimary');
    await wait("document.querySelector('#stopPrimary').hidden");
    await top('close');
    await resize(400,490);
    const checkRows = async stacked => {
        const [name,time,network,full,title] = await js(`['roomName','duration','network','fullscreen','titlebar'].map(id=>{
            const el=document.getElementById(id), r=el.getBoundingClientRect();
            return [r.width,r.top+r.height/2,r.right,r.bottom];
        })`);
        assert.ok(name[0] > 0 && time[0] > 0 && network[0] > 0 && full[0] > 0);
        assert.equal(time[1],network[1]);
        assert.equal(name[1],time[1]);
        assert.equal(time[1] > full[1],stacked);
        assert.equal(title[3],stacked ? 76 : 40);
        assert.equal(page.getBounds().y,Math.round(title[3]*host.getZoomFactor()));
        assert.ok(full[2] <= title[2]);
        assert.ok(await tools("document.querySelector('#toolbar').scrollWidth<=innerWidth+1"));
    };
    await checkRows(true);
    const self = await web("document.querySelector('#self').getBoundingClientRect().bottom");
    assert.ok(self + page.getBounds().y < bar.getBounds().y,'fixture label behind controls');
    await shot('narrow');
    for (const id of ['info','duration']) {
        await top(id);
        assert.equal(pop.getBounds().y,page.getBounds().y+8);
        await shot('narrow-'+id);
    }
    await top('network');
    await shot('narrow-network');
    await tap(2,'dismiss');
    assert.ok(!shown());
    await tool('tools');
    await shot('overflow');
    await top('settings');
    await top('close');
    await tool('pin');
    await top('duration');
    const inset = await js("innerWidth - document.querySelector('#captionArea').offsetWidth");
    for (const [width,stacked] of [[780,false],[inset+559,true],[inset+560,false],[540,true],[760,false],[400,true]]) {
        await resize(width,560);
        await checkRows(stacked);
        assert.equal(bottom(),bar.getBounds().y);
        if (width === inset+559 || width === inset+560) await shot('breakpoint-'+(width-inset));
        assert.ok(shown());
        assert.equal(pop.getBounds().y,page.getBounds().y+8);
    }
    await tap(2,'dismiss');
    await tool('pin');
    if (native) {
        host.setZoomFactor(1.25);
        await delay(600);
        win.setContentSize(400,490);
        await delay(450);
        assert.deepEqual(await js('[innerWidth,innerHeight]'),[320,392]);
        await checkRows(true);
        await top('info');
        assert.equal(pop.getBounds().y,page.getBounds().y+10);
        await shot('zoom-125');
        await tap(2,'dismiss');
        host.setZoomFactor(1);
        await delay(600);
    }
    await resize(1060,835);
    await checkRows(false);
    await shot('wide');
    await web('sample.meetingMs+=1000');
    await wait("document.querySelector('#duration').textContent==='00:23:33'");
    await checkRows(false);
    await web('sample.meetingMs-=1000');
    await tool('tools');
    await top('native');
    assert.equal(await web("document.querySelector('#new-toolbox').getClientRects().length"),1);
    assert.equal(await tools("!!document.querySelector('#mic')"),false);
    await shot('web-controls');
    await tool('returnPlus');
    assert.equal(await web("document.querySelector('#new-toolbox').getClientRects().length"),0);
    if (native) {
        await tap(0,'name');
        await delay(3900);
        assert.ok(!bar.getVisible());
        await shot('idle');
        await move(540,350);
        assert.ok(bar.getVisible());
        await tool('pin');
        await top('fullscreen');
        assert.ok(win.isFullScreen() && !win.isMaximized());
        const caption = views()[3];
        assert.ok(caption.getVisible());
        const original = page.getBounds();
        assert.equal(original.y,0);
        assert.equal(bottom(),bar.getBounds().y);
        await shot('fullscreen');
        await tap(0,'name');
        await delay(2900);
        assert.ok(!caption.getVisible(),'fullscreen idle');
        assert.deepEqual(page.getBounds(),original);
        await shot('fullscreen-idle');
        await move(280,1);
        assert.ok(caption.getVisible(),'fullscreen edge');
        await move(260,24);
        await delay(2700);
        assert.ok(caption.getVisible(),'fullscreen hover');
        await shot('fullscreen-edge');
        await tap(3,'network');
        assert.ok(shown());
        await move(360,225);
        await delay(2800);
        assert.ok(shown() && caption.getVisible(),'fullscreen popup');
        assert.deepEqual(page.getBounds(),original);
        await shot('fullscreen-popup');
        await tap(2,'dismiss');
        await delay(2850);
        assert.ok(!shown() && !caption.getVisible(),'resume hiding');
        await tap(0,'name');
        input('key',64);
        await delay(2900);
        assert.ok(caption.getVisible(),'F6');
        assert.equal(await caption.webContents.executeJavaScript('document.activeElement.id'),'info');
        await shot('fullscreen-keyboard');
        input('key',28);
        await delay(380);
        assert.ok(shown(),'Enter');
        await escape();
        assert.ok(!shown() && win.isFullScreen(),'dismiss before exit');
        await escape();
        await delay(320);
        assert.ok(!win.isFullScreen());
        assert.equal(page.getBounds().y,40);
        assert.equal(bottom(),bar.getBounds().y);
        await shot('restored');
        await tool('pin');
        assert.equal(bottom(),win.getContentSize()[1]);
        console.log('FULLSCREEN_OK');
        const bounds = win.getContentBounds();
        const system = async dx => {
            const pos = win.getContentBounds();
            input(pos.x+pos.width-dx,pos.y+22,'down','up');
            await delay(550);
        };
        await system(59);
        assert.ok(win.isMaximized() && !win.isFullScreen(),'maximize');
        await shot('maximized');
        await system(59);
        assert.ok(!win.isMaximized(),'restore');
        const drag = async (x,y,dx,dy) => {
            await require('node:util').promisify(require('node:child_process').execFile)(pointer,
                [x,y,'down',x+10,y+10,x+dx,y+dy,'up'].map(String));
            await delay(450);
        };
        await drag(bounds.x+600,bounds.y+22,50,30);
        assert.notEqual(win.getContentBounds().x,bounds.x,'drag');
        let pos = win.getContentBounds();
        input(pos.x+600,pos.y+22,'down','up','down','up');
        await delay(500);
        assert.ok(win.isMaximized(),'double click');
        await system(59);
        pos = win.getContentBounds();
        await drag(pos.x+pos.width+2,pos.y+pos.height+2,-50,-30);
        assert.notEqual(win.getContentBounds().width,pos.width,'resize');
        await system(96);
        assert.ok(win.isMinimized(),'minimize');
        win.restore();
        win.focus();
        await delay(550);
        assert.ok(!win.isMinimized());
        console.log('WINDOW_CONTROLS_OK');
        await tool('share');
        await top('independent');
        await top('launch');
        await wait("!document.querySelector('#stopPrimary').hidden");
        await top('close');
        await top('fullscreen');
        await tap(0,'name');
        // Fullscreen and the first screen snapshot are asynchronous. Start
        // checking after both have reached the UI, then allow the surfaces to settle.
        await wait("full && !titleVisible && quiet && mode==='primary'");
        await delay(300);
        assert.ok(!views()[3].getVisible() && !shown() && bar.getVisible());
        assert.equal(await tools("document.querySelector('#toolbar').children.length"),1);
        await shot('fullscreen-stop');
        await tool('stopPrimary');
        await wait("document.querySelector('#stopPrimary').hidden");
        assert.equal(await web("primaryHistory.at(-1).getVideoTracks()[0].readyState"),'ended');
        await escape();
        await delay(400);
        await tool('leave');
        await top('confirm');
        await wait("!!document.querySelector('#joinNow').offsetWidth");
        const longName = '项目例会与学期总结演示文稿评审及游戏视频共享';
        await js("document.querySelector('#url').value='https://meet.invalid/"+longName+"'");
        await top('joinNow');
        await wait("!!document.querySelector('#summary').offsetWidth");
        await delay(650);
        const current = source();
        await web("window.enter()");
        await wait("!document.querySelector('#share').disabled");
        await resize(400,490);
        assert.ok(await js("document.querySelector('#roomName').scrollWidth > document.querySelector('#roomName').clientWidth"));
        await shot('narrow-long');
        await top('info');
        assert.ok((await views()[2].webContents.executeJavaScript('document.body.innerText')).includes(longName));
        await shot('narrow-long-detail');
        await tap(2,'dismiss');
        await resize(1060,835);
        await tool('share');
        await top('launch');
        await wait("!document.querySelector('#stop').hidden");
        win.focus();
        await delay(400);
        let closed = false;
        win.on('closed', () => { closed = true; });
        const guest = require('electron').BrowserWindow.getAllWindows().find(w=>w!==win);
        require('electron').app.on('before-quit',event=>event.preventDefault());
        const fixture = async (wc,series) => wc.executeJavaScript(`(() => {
            const call = window.plusCall;
            document.querySelector('small').textContent='离线样例';
            const stats = ${JSON.stringify({...sample,series,startedAtMs:null,meetingMs:null})};
            if (stats.series === 2) stats.network = {status:'live',path:'P2P',rttMs:18,upBps:420000};
            window.plusCall = async (...args) => {
                const data = await call(...args);
                return args[0] === 'state' ? {...data,meetingStats:stats} : data;
            };
        })()`);
        await fixture(current,1);
        await fixture(guest.webContents,2);
        await wait("document.querySelector('#duration').textContent==='本机 00:18:40'");
        await top('network');
        await tap(2,'link');
        assert.match(await views()[2].webContents.executeJavaScript('document.body.innerText'),/独立共享网络[\s\S]*420 kbps/);
        await shot('guest-network');
        await tap(2,'dismiss');
        await resize(400,490);
        await shot('narrow-sharing');
        await system(22);
        assert.ok(closed && current.isDestroyed() && guest.isDestroyed(),'system close release');
        console.log('SYSTEM_CLOSE_OK');
    }
    console.log('BARS_OK');
};
