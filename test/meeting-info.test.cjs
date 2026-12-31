const { test } = require('node:test');
const assert = require('node:assert/strict');
const meetingInfo = require('../app/meeting-info.js');
const room = meetingInfo.room(new URL('https://meet.invalid/学习小组'),'小禾');
const fields = popup => Object.fromEntries(popup.groups.flat());

test('meeting summary uses readable room names without login parameters, credentials or embedded tokens', () => {
    assert.equal(room.link,'https://meet.invalid/学习小组');
    for (const path of ['Study?jwt=secret#config','tenant;token=secret/Study','Study%3ftoken=secret',
        'eyJhbGciOiJIUzI1NiJ9.secret.signature']) {
        const safe = meetingInfo.room(new URL('https://user:secret@meet.invalid/'+path),'小禾');
        assert.doesNotMatch(JSON.stringify(meetingInfo({},safe).info),/secret|user:|jwt=|config/);
    }
});

test('unstarted, unknown and local clocks remain distinct from a verified meeting clock', () => {
    assert.equal(meetingInfo({},room).time,'未开始');
    assert.equal(meetingInfo({joined:true},room).time,'未知');
    const stats = {joinedMs:0,sharingMs:0,meetingMs:3600000};
    const data = {joined:true,meetingStats:stats};
    assert.equal(meetingInfo(data,room).time,'本机 00:00:00');
    assert.equal(fields(meetingInfo(data,room).duration)['会议开始'],'未知');
    stats.startedAtMs = 1798698000000;
    stats.joinedMs = 82500;
    stats.total = {sharingMs:5000};
    const view = meetingInfo(data,room);
    assert.equal(view.time,'01:00:00');
    assert.equal(fields(view.duration)['本机参会'],'00:01:22');
    assert.equal(fields(view.duration)['本机共享'],'00:00:05');
});

test('network detail keeps endpoint rates, estimates, totals and missing values separate', () => {
    const main = {status:'live',path:'P2P',type:'wifi',upBps:0,downBps:1250000,availableDownBps:2500000,
        sentBytes:1024,receivedBytes:0,rttMs:0};
    const guest = {network:{status:'live',path:'JVB',upBps:125000,sentBytes:1024}};
    const data = {joined:true,meetingStats:{network:main,guest,total:{sentBytes:2048}}};
    const view = meetingInfo(data,room);
    const stats = fields(view.network);
    assert.equal(stats['上传速率'],'0 bps');
    assert.equal(stats['下载速率'],'1.25 Mbps');
    assert.equal(stats['可用下行（估计）'],'2.5 Mbps');
    assert.equal(stats['可用上行（估计）'],'未知');
    assert.equal(stats['累计上传'],'1 KiB');
    assert.equal(stats['往返延时'],'0 ms');
    const other = fields(meetingInfo(data,room,false,true).network);
    assert.equal(other['本场合计上传'],'2 KiB');
    assert.equal(other['上传速率'],'125 kbps');
    assert.equal(other['往返延时'],'未知');
    for (const status of ['live','offline','stale']) {
        main.status = status;
        const expired = meetingInfo(data,room,status === 'live');
        assert.notEqual(expired.state,'live');
        assert.equal(fields(expired.network)['可用下行（估计）'],'未知');
        assert.equal(fields(expired.network)['下载速率'],'未知');
        assert.equal(fields(expired.network)['累计下载'],'0 B');
    }
});
