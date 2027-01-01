const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { bindNotifications } = require('../app/sdk/notify/native.cjs');

async function setup(t) {
    t.mock.timers.enable({apis:['setTimeout']});
    let now = 0, items = [];
    t.mock.method(performance,'now',()=>now);
    const { createNotices } = await import('../app/sdk/notify/notices.js');
    const sent = [];
    const notices = createNotices(next=>{ items = next; },kind=>sent.push(kind));
    return { ...notices, sent, items:()=>items, tick(ms){ now += ms; t.mock.timers.tick(ms); } };
}

test('bounded bursts, manual close, expiration and teardown',async t=>{
    const n = await setup(t);
    for (let i = 0; i < 160; i++) n.emit('joined');
    assert.deepEqual(n.sent,['joined']);
    assert.equal(n.items()[0].text,'99+ 人入会');
    n.tick(2000);
    n.emit('left');
    n.tick(500);
    assert.equal(n.items()[0].kind,'left');
    n.emit('permission');
    n.emit('offline');
    n.emit('error');
    assert.deepEqual(n.items().map(i=>i.kind),['permission','offline','error']);
    n.emit('joined');
    n.tick(60000);
    assert.equal(n.items().length,3);
    n.dismiss('media');
    n.emit('device');
    n.tick(9999);
    assert.equal(n.items().length,3);
    n.tick(1);
    assert.equal(n.items().length,2);
    n.emit('joined');
    n.dispose();
    n.emit('error');
    n.tick(5000);
    assert.deepEqual(n.items(),[]);
});

test('roster, role and connection edges only, ignore remote data',async t=>{
    const n = await setup(t);
    const {watchConference} = await import('../app/sdk/notify/notices.js');
    const room = new EventEmitter();
    let host = false;
    room.getParticipants = ()=>[{isModerator:()=>host}];
    room.isModerator = ()=>false;
    const events = Object.fromEntries(['CONFERENCE_JOINED','USER_JOINED','USER_LEFT','USER_ROLE_CHANGED',
        'CONNECTION_INTERRUPTED','CONNECTION_RESTORED','KICKED','CONFERENCE_FAILED'].map(k=>[k,k]));
    const stop = watchConference(room,events,n);
    room.emit('USER_JOINED');
    room.emit('CONFERENCE_JOINED');
    room.emit('CONNECTION_RESTORED');
    n.emit({kind:'device'});
    n.emit('constructor');
    assert.deepEqual(n.sent,[]);
    host = true;
    room.emit('USER_JOINED','synthetic');
    for (let i = 0; i < 50; i++) room.emit('USER_ROLE_CHANGED');
    room.emit('USER_LEFT');
    room.emit('CONNECTION_INTERRUPTED');
    room.emit('CONNECTION_INTERRUPTED');
    n.tick(60000);
    room.emit('CONNECTION_RESTORED');
    room.emit('CONNECTION_RESTORED');
    assert.deepEqual(n.sent,['joined','host','left','offline','online']);
    assert.equal(n.items()[0].text,'连接已恢复');
    stop();
    assert.equal(room.eventNames().length,0);
    n.dispose();
});

function fixture(t) {
    const clock = { now:0 };
    t.mock.method(performance,'now',()=>clock.now);
    const shown = [];
    class Fake extends EventEmitter {
        static isSupported() { return true; }
        constructor(options) { super(); this.options = options; }
        show() { shown.push(this); }
        close() { this.closed = true; }
    }
    const frame = {};
    const wc = Object.assign(new EventEmitter(),{ipc:new EventEmitter(),mainFrame:frame,isDestroyed:()=>false});
    const view = {webContents:wc};
    const win = Object.assign(new EventEmitter(),{
        contentView:{children:[view]}, isDestroyed:()=>false,
        isMinimized:()=>win.mini, isFocused:()=>win.front, front:true, mini:false,
        focus:()=>{ win.front = true; win.emit('focus'); },
        restore:()=>{ win.mini = false; }
    });
    const dispose = bindNotifications(win,view,f=>f === frame,Fake);
    const send = (kind,overrides={})=>wc.ipc.emit('sdk-notice',{sender:wc,senderFrame:frame,...overrides},kind);
    return {win,wc,send,shown,clock,Fake,dispose};
}

test('foreground, blur, global and per-event throttles, minimize and restore',t=>{
    const {win,send,shown,clock} = fixture(t);
    send('joined');
    assert.equal(shown.length,0);
    win.front = false;
    send('joined');
    send('left');
    assert.equal(shown.length,1);
    assert.deepEqual(shown[0].options,{title:'EverMeet',body:'有成员加入会议',silent:true,timeoutType:'default'});
    win.focus();
    assert.ok(shown[0].closed);
    win.mini = true;
    clock.now = 6000;
    send('joined');
    assert.equal(shown.length,1);
    send('left');
    shown[1].emit('click');
    assert.equal(win.mini,false);
    assert.ok(win.front);
    clock.now = 30000;
    win.front = false;
    send('joined');
    shown[2].emit('click');
    assert.ok(win.front);
});

test('reject wrong frames, stale windows, arbitrary events and late clicks',t=>{
    const {win,wc,send,shown,dispose} = fixture(t);
    win.front = false;
    send('error',{senderFrame:{}});
    send('error',{sender:{}});
    send('synthetic');
    send(['error']);
    send({kind:'error'});
    assert.equal(shown.length,0);
    send('error');
    win.contentView.children = [];
    shown[0].emit('click');
    assert.ok(!win.front);
    wc.emit('destroyed');
    dispose();
    assert.equal(wc.ipc.listenerCount('sdk-notice'),0);
    assert.ok(shown[0].closed);
    assert.equal(win.listenerCount('focus'),0);
});

test('failed, denied and unsupported notifications fall back safely',t=>{
    const {win,Fake,clock,shown,send} = fixture(t);
    win.front = false;
    Fake.isSupported = ()=>false;
    send('error');
    Fake.isSupported = ()=>true;
    clock.now += 6000;
    send('device');
    shown[0].emit('failed');
    shown[0].emit('click');
    assert.ok(!win.front);
    Fake.prototype.show = ()=>{ throw Error('denied'); };
    clock.now += 6000;
    send('permission');
    win.emit('closed');
    assert.equal(shown.length,1);
});

test('a confirmed short recovery replaces the stale native outage summary',t=>{
    const {win,send,shown,clock} = fixture(t);
    win.front = false;
    send('offline');
    clock.now = 1000;
    send('online');
    assert.ok(shown[0].closed);
    assert.equal(shown[1].options.body,'会议连接已恢复');
    send('offline');
    assert.ok(shown[1].closed);
    assert.equal(shown.length,2);
});

test('member pins replace only foreground feedback and never notify the OS',async t=>{
    const n=await setup(t);
    n.pin('One',true,false);
    assert.equal(n.items()[0].hint,'可以通过上方固定按钮点击解除固定');
    n.tick(1500);
    n.pin('Two',true,true);
    assert.equal(n.items().length,1);
    assert.equal(n.items()[0].text,'Pinned Two');
    n.pin('Two',false,true);
    assert.equal(n.items()[0].hint,'');
    assert.equal(n.items()[0].text,'Unpinned Two');
    n.tick(2000);
    assert.equal(n.items().length,1);
    n.tick(1200);
    assert.deepEqual(n.items(),[]);
    assert.deepEqual(n.sent,[]);
});
