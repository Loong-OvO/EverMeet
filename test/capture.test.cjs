const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { randomUUID } = require('node:crypto');
const { setImmediate: next, setTimeout: delay } = require('node:timers/promises');
const { profile, guestAddress, guestMedia, systemSession } = require('../app/capture/session.cjs');
const { capture, capability } = require('../app/capture/audio.cjs');
const { broker, screens, systemPicker } = require('../app/capture/display.cjs');
const { external, sources, verified } = require('../app/capture/pipewire.cjs');
const { address, room } = require('../app/policy.cjs');
const attach = require('../app/bridge.cjs');
const origin = 'https://meet.invalid';
const target = room(origin+'/room','A+B & 同学');

test('old preset remains silent, mixed diagnostics, empty and implicit modes are rejected', () => {
    assert.deepEqual(profile(),{width:1920,height:1080,fps:20,hint:'motion',tone:false,video:true,systemAudio:false});
    for (const options of [{video:false},{systemAudio:1},{video:0},{tone:true,systemAudio:true}]) {
        assert.throws(() => profile(options));
    }
    assert.equal(profile({tone:'yes'}).tone,false);
});

test('pre-navigation guestAddress passes explicit audio flags and never loosens initial device policy', () => {
    for (const config of [{},{tone:true},{systemAudio:true},{systemAudio:true,video:false}]) {
        const options = profile({mode:'document', ...config});
        const expected = Boolean(config.systemAudio || config.tone);
        const baseline = guestAddress(target,options);
        const url = guestAddress(target,options,(initial,actual,audio) => {
            assert.equal(initial,address(target,true));
            assert.equal(actual,options);
            assert.equal(audio,expected);
            return attach.guestAddress ? attach.guestAddress(initial,actual,audio) : baseline;
        });
        for (const value of [baseline,url]) {
            const parsed = new URL(value);
            assert.equal(parsed.pathname,'/room');
            const params = new URLSearchParams(parsed.hash.slice(1));
            assert.equal(params.get('config.startSilent'),expected ? null : 'true');
            assert.deepEqual(JSON.parse(params.get('config.desktopSharingFrameRate')),{max:8});
            assert.equal(JSON.parse(params.get('userInfo.displayName')),'A+B & 同学（共享）');
            for (const key of ['disableInitialGUM','startWithAudioMuted','startWithVideoMuted']) {
                assert.equal(params.get('config.'+key),'true');
            }
        }
    }
    assert.throws(() => guestAddress(target,profile({systemAudio:true}),s => s));
    assert.throws(() => guestAddress(target,profile(),s => s.replace('disableInitialGUM=true','disableInitialGUM=false')));
    assert.throws(() => guestAddress(target,profile(),s => s.replace('meet.invalid','other.invalid')));
});

test('only screens are offered, monitor identity is not array order', () => {
    const list = screens([{id:'window:9:0'}, {id:'screen:-1:0'}, {id:'screen:2:0',display_id:'8'},
        {id:'screen:4:0',name:'Portal'}, {id:'screen:1:2:3'}],
    [{id:7},{id:8,label:'Display',size:{width:1920,height:1080}}]);
    assert.deepEqual(list.map(s => s.label),['屏幕 1  Display  1920 × 1080','屏幕 2  Portal']);
});

test('unauthorized, parallel, stale and unplugged picker requests cannot open a capture page', async () => {
    const screen = new EventEmitter();
    screen.getAllDisplays = () => [];
    const wc = Object.assign(new EventEmitter(), { mainFrame:{url:origin},isDestroyed:()=>false,
        ipc:{handle:(_,f)=>{ wc.pick = () => f({senderFrame:wc.mainFrame},randomUUID()); }} });
    let allowed = false, resolve, attempts = 0;
    const display = broker({wc,origin,platform:'win32',allowed:()=>allowed,report:assert.fail,ended:assert.fail},{
        screen,desktopCapturer:{ getSources:async () => [{id:'screen:0:0'}] },
        dialog:{ showMessageBox:(_,opts) => {
            attempts++;
            assert.equal(opts.defaultId,0);
            assert.equal(opts.cancelId,0);
            return new Promise(r=>{resolve = r;});
        } }
    });
    assert.equal(await wc.pick(),false);
    allowed = true;
    for (const action of [() => {allowed = false;}, () => screen.emit('display-removed'),
        () => wc.emit('did-start-navigation',{isMainFrame:true}), () => display.stop()]) {
        const pending = wc.pick();
        await next();
        assert.equal(await wc.pick(),false);
        action();
        resolve({response:1});
        assert.equal(await pending,false);
        assert.ok(!display.live);
        allowed = true;
    }
    assert.equal(attempts,4);
    wc.emit('destroyed');
    assert.equal(screen.listenerCount('display-removed'),0);
});

test('no fallback to an endpoint, browser loopback, or missing platform helpers', () => {
    for (const result of [capability('win32','10.0.19045',()=>true),capability('win32','10.0.26100',()=>false),
        capability('linux','',()=>false),capability('darwin','',()=>true)]) {
        assert.equal(result.available,false);
        assert.ok(result.reason);
    }
    assert.match(capability('darwin','',()=>true).reason,/macOS/);
    assert.equal(capability('linux','',()=>true).available,true);
    assert.equal(capability('win32','10.0.20348',()=>true).available,process.arch === 'x64');
});

test('audio authorization is single-use and bound to the current document, pair and ack stream',
    {skip:!capability().available}, async () => {
        for (const mode of ['cancel','stale','unpair','revoke','backpressure','stop']) {
            let opened = 0, closed = 0, send, reason, valid = true;
            const frame = {url:origin,executeJavaScript:async () => true,postMessage:()=>{}};
            const wc = {isDestroyed:()=>false,mainFrame:frame};
            class Channel {
                port1 = Object.assign(new EventEmitter(),{start(){},postMessage(){},close(){}});
            }
            const session = systemSession({wc,origin,valid:()=>valid,failed:value=>{reason = value;}},{
                app:{getPath:()=>''},MessageChannelMain:Channel,
                dialog:{showMessageBox:async (_,opts) => {
                    assert.equal(opts.defaultId,0);
                    return {response:mode === 'cancel' ? 0 : 1};
                }}
            }, opts => { opened++; send = opts.send; return () => closed++; });
            if (mode === 'stale') wc.mainFrame = {url:origin};
            if (mode === 'unpair') valid = false;
            if (mode === 'stop') session.stop();
            await next();
            if (mode === 'revoke' || mode === 'backpressure') {
                assert.equal(opened,1);
                if (mode === 'revoke') valid = false;
                for (let i=0;i<21;i++) send(new Int16Array(1920));
                assert.equal(closed,1);
            } else assert.equal(opened,0);
            assert.equal(session.live,false);
            if (mode !== 'stop') assert.ok(reason);
            session.stop();
            assert.equal(closed,opened);
        }
    });

test('PCM is discarded until verified, handles partial reads, saturates stereo and stops on revocation',async () => {
    let fail, error;
    const packets = [];
    const stop = capture({send:frame=>packets.push(frame),error:reason=>{ error = reason; },backend:api=>{
        const a = api.input(), b = api.input();
        a(Buffer.alloc(19200));
        b(Buffer.alloc(19200));
        api.ready();
        const samples = Buffer.alloc(19200);
        for (let i=0;i<samples.length;i+=4) {
            samples.writeInt16LE(-20000,i);
            samples.writeInt16LE(5000,i+2);
        }
        a(samples.subarray(0,721)); a(samples.subarray(721)); b(samples);
        fail = api.fail;
    }});
    try {
        await delay(125);
        assert.ok(packets.length);
        assert.deepEqual([...packets[0].slice(0,4)],[-32768,10000,-32768,10000]);
        const count = packets.length;
        fail('revoked');
        await delay(50);
        assert.equal(packets.length,count);
        assert.equal(error,'revoked');
    } finally { stop(); }
});

test('PipeWire requires an independent process, active stereo sink, pinned tap and no extra links',
    {skip:process.platform !== 'linux'}, () => {
        assert.equal(external(process.pid,new Set()),false);
        assert.equal(external(0,new Set()),false);
        const graph = new Map();
        function add(id,type,props) {
            graph.set(id,{id,type:'PipeWire:Interface:'+type,info:{state:type === 'Link' ? 'active' : 'running',
                props:{'object.serial':id+100,...props}}});
        }
        add(1,'Client',{'pipewire.sec.pid':99,'application.process.id':99,'pipewire.sec.uid':process.getuid(),
            'pipewire.protocol':'protocol-native'});
        add(2,'Node',{'client.id':1,'media.class':'Stream/Output/Audio'});
        add(3,'Node',{'media.class':'Audio/Sink'});
        add(4,'Client',{'pipewire.sec.pid':88});
        add(5,'Node',{'client.id':4,'media.class':'Stream/Input/Audio','node.name':'tap','target.object':102,
            'node.dont-fallback':true,'node.dont-move':true,'node.dont-reconnect':true,'stream.dont-remix':true});
        for (const [i,ch] of ['FL','FR'].entries()) {
            for (const n of [2,3,5]) add(n*10+i,'Port',{'node.id':n,'audio.channel':ch});
            for (const n of [3,5]) add(n*10+2+i,'Link',{'link.output.node':2,'link.output.port':20+i,
                'link.input.node':n,'link.input.port':n*10+i});
        }
        assert.equal(sources(graph,()=>false).length,0);
        const [source] = sources(graph,()=>true);
        const tap = {source,pid:88,name:'tap'};
        assert.equal(verified(graph,tap),true);
        for (const [id,key,value] of [[1,'application.process.id',98],[1,'client.api','pipewire-pulse'],
            [2,'node.virtual',true],[2,'media.class','Audio/Source'],[20,'port.monitor',true],[31,'audio.channel','FL']]) {
            const p = graph.get(id).info.props;
            const before = p[key];
            p[key] = value;
            assert.equal(sources(graph,()=>true).length,0);
            p[key] = before;
        }
        graph.get(5).info.props['node.dont-move'] = false;
        assert.throws(() => verified(graph,tap));
        graph.get(5).info.props['node.dont-move'] = true;
        add(60,'Link',{'link.output.node':3,'link.input.node':5});
        assert.throws(() => verified(graph,tap));
        graph.delete(60);
        graph.get(52).info.props['object.serial']++;
        assert.throws(() => verified(graph,tap));
    });

test('capture, negotiated senders and gain availability remain distinct for both bridge versions', () => {
    assert.deepEqual(guestMedia({}, {volume:.6},false,true),{
        shareAudio:true,shareCapturing:false,guestGain:.6
    });
    const observed = {shareAudioSender:true,screenSender:false,shareAudioBlocked:false,
        shareGainAvailable:true,guestGain:.25};
    assert.deepEqual(guestMedia(observed,{volume:.6},true,true),{
        ...observed,shareCapturing:true,shareAudio:true
    });
    const blocked = guestMedia({...observed,shareAudioBlocked:true},{},true,false);
    assert.ok(blocked.shareAudioBlocked);
    assert.equal(blocked.shareAudioSender,false);
    assert.equal(blocked.shareGainAvailable,false);
    assert.deepEqual(guestMedia({screenSender:'yes',shareAudioSender:1,guestGain:NaN},{},true,false),{
        shareCapturing:true,shareAudio:false
    });
});

test('regular sharing refuses every audio path and checks custom target ranges', () => {
    const ordinary = {independent:false,mode:'custom',width:640,height:2160,fps:60,hint:'detail',kbps:100};
    assert.equal(profile(ordinary).kbps,100);
    assert.equal(profile({...ordinary,kbps:''}).kbps,undefined);
    for (const invalid of [{tone:true},{systemAudio:true},{independent:0},{hint:'music'},{mode:'toString'},
        {width:639},{height:2161},{fps:true},{kbps:99},{kbps:50001},{kbps:1.5}]) {
        assert.throws(()=>profile({...ordinary,...invalid}));
    }
});

test('a single portal selection keeps the original monitor even without a display mapping',()=>{
    const source={id:'screen:-1:0',display_id:''}, monitors=[{id:1},{id:2}];
    assert.equal(screens([source],monitors,true)[0].source,source);
    assert.deepEqual(screens([source],monitors,false),[]);
    for (const id of ['window:-1:0','window:16:0','screen:2:0:s']) {
        const chosen = {id};
        assert.equal(screens([chosen],monitors,true)[0].source,chosen);
        assert.deepEqual(screens([chosen,source],monitors,true),[]);
        assert.deepEqual(screens([chosen],monitors,false),[]);
    }
    assert.deepEqual(screens([],monitors,true),[]);
    for (const id of ['','screen:invalid','tab:1:0','window:1:2:x','window:42:0:1']) {
        assert.deepEqual(screens([{id}],monitors,true),[]);
    }
});

test('portal requests cannot be reused across a cancelled meeting and its replacement',async t=>{
    assert.equal(systemPicker('win32',{WAYLAND_DISPLAY:'test'}),false);
    assert.equal(systemPicker('linux',{XDG_SESSION_TYPE:'x11',WAYLAND_DISPLAY:'test'}),false);
    const previous = process.env.XDG_SESSION_TYPE;
    process.env.XDG_SESSION_TYPE='wayland';
    t.after(()=>{
        if (previous===undefined) delete process.env.XDG_SESSION_TYPE;
        else process.env.XDG_SESSION_TYPE=previous;
    });
    let finish, calls=0, confirmations=0;
    const screen = new EventEmitter();
    const env = {screen,desktopCapturer:{getSources:({types})=>{
        assert.deepEqual(types,['screen','window']);
        calls++;
        return new Promise(resolve=>{finish=resolve;});
    }},dialog:{showMessageBox:async(_,opts)=>{
        assert.equal(opts.cancelId,0);
        confirmations++;
        return {response:0};
    }}};
    function meeting() {
        const wc=Object.assign(new EventEmitter(),{mainFrame:{url:origin},isDestroyed:()=>false,
            ipc:{handle:(_,fn)=>{ wc.pick=()=>fn({senderFrame:wc.mainFrame},randomUUID()); }}});
        wc.display=broker({wc,origin,platform:'linux',allowed:()=>true,report:()=>{},ended:assert.fail},env);
        return wc;
    }
    const old=meeting(),fresh=meeting(),source={id:'window:5:0'};
    const pending=old.pick();
    old.display.stop();
    assert.equal(await fresh.pick(),false);
    assert.equal(calls,1);
    finish([source]);
    assert.equal(await pending,false);
    for (const result of [[],[source,source],[source]]) {
        const choice=fresh.pick();
        screen.emit('display-added');
        finish(result);
        assert.equal(await choice,false);
        assert.ok(!fresh.display.busy);
    }
    assert.equal(confirmations,1);
    assert.equal(calls,4);
});
