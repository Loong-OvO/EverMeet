'use strict';

// Presentation only. Never extrapolate wall time, add transport counters, or
// derive a bandwidth estimate from a transfer rate.
function meetingInfo(data, room, stale, guestSelected) {
    const unknown = '未知';
    const valid = n => Number.isFinite(n) && n >= 0;
    const stats = data.meetingStats || {};
    const total = stats.total;
    const clock = ms => {
        if (!valid(ms)) return unknown;
        const seconds = Math.floor(ms / 1000);
        return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n => String(n).padStart(2,'0')).join(':');
    };
    const start = stats.startedAtMs;
    const date = valid(start) && start > 0 && start < 8.64e15
        ? new Date(start).toLocaleString('zh-CN',{hour12:false}) : unknown;
    const local = date === unknown || !valid(stats.meetingMs);
    const begun = data.joined || stats.phase === 'reconnecting' || (valid(stats.joinedMs) && stats.joinedMs > 0);
    const time = !begun ? '未开始' : !local ? clock(stats.meetingMs)
        : valid(stats.joinedMs) ? '本机 ' + clock(stats.joinedMs) : unknown;
    const info = {
        title:'会议详情', action:'invite', label:'复制邀请链接',
        groups:[
            [['会议名称',room.name],room.link ? ['会议链接',room.link] : ['会议站点',room.origin]],
            [['我的昵称',room.user],['我的身份',stats.isModerator === true ? '主持人'
                : stats.isModerator === false ? '参会者' : unknown,true],
            ['在线连接（含共享）',Number.isInteger(stats.participantCount) && stats.participantCount > 0 ? stats.participantCount : unknown]]
        ]
    };
    const duration = {
        title:'会议时长',
        groups:[
            [['会议开始',date],['全会时长',begun ? local ? unknown : clock(stats.meetingMs) : '未开始']],
            [['本机参会',clock(stats.joinedMs)],['本机共享',clock(total ? total.sharingMs : data.sharing ? null : stats.sharingMs)]]
        ]
    };
    if (stats.guest) duration.groups.push([['普通共享',clock(stats.sharingMs)],['本次独立共享',clock(stats.guest.sharingMs)]]);
    const format = (n,units,base) => {
        if (!valid(n)) return unknown;
        let i = 0;
        while (i < units.length - 1 && n >= base) { i++; n /= base; }
        return Number(n.toFixed(i ? 2 : 0)) + ' ' + units[i];
    };
    const rate = n => format(n,['bps','kbps','Mbps','Gbps'],1000);
    const bytes = n => format(n,['B','KiB','MiB','GiB'],1024);
    const status = endpoint => {
        const value = endpoint?.network?.status;
        if (value === 'offline' || endpoint?.phase === 'reconnecting') return 'offline';
        if (stale || value === 'stale') return 'stale';
        return value === 'live' ? 'live' : 'unknown';
    };
    const labels = {unknown:'状态未知',live:'已连接',offline:'连接中断',stale:'等待更新'};
    const guest = Boolean(guestSelected && stats.guest);
    const endpoint = guest ? stats.guest : stats;
    const current = status(endpoint);
    const net = endpoint.network || {};
    const live = current === 'live' ? net : {};
    const types = {wifi:'Wi-Fi',ethernet:'以太网',cellular:'移动网络',bluetooth:'蓝牙',wimax:'WiMAX'};
    const environment = typeof net.type === 'string' && Object.hasOwn(types,net.type) ? types[net.type] : unknown;
    const transport = net.path || (!guest && data.transport);
    const path = transport === 'JVB' ? '会议桥 JVB' : transport === 'P2P' ? '点对点 P2P' : unknown;
    const network = {
        title:guest ? '独立共享网络' : '主会议网络',
        groups:[
            [['连接状态',labels[current],true],['网络环境',environment],['传输路径',path],
                ['往返延时',valid(live.rttMs) ? Math.round(live.rttMs) + ' ms' : unknown]],
            [['上传速率',rate(live.upBps)],['下载速率',rate(live.downBps)],
                ['可用上行（估计）',rate(live.availableUpBps)],['可用下行（估计）',rate(live.availableDownBps)]],
            [['累计上传',bytes(net.sentBytes)],['累计下载',bytes(net.receivedBytes)]]
        ]
    };
    if (stats.guest) {
        network.action = 'networkPeer';
        network.label = guest ? '查看主会议网络' : '查看独立共享网络';
    }
    if (total && (stats.guest || total.sentBytes !== net.sentBytes || total.receivedBytes !== net.receivedBytes)) {
        network.groups.push([['本场合计上传',bytes(total.sentBytes)],['本场合计下载',bytes(total.receivedBytes)]]);
    }
    return {time, state:status(stats), label:labels[status(stats)], info, duration, network};
}
// The host retains the original validated invitation for copying. Avoid
// displaying tenant paths, encoded parameters or token-like path segments.
meetingInfo.room = (url,user) => {
    const raw = decodeURIComponent(url.pathname.split('/').at(-1));
    const simple = /^[\p{L}\p{N}_ -]+$/u.test(raw) && !/^[A-Za-z0-9_-]{64,}$/.test(raw);
    const name = simple ? raw : '会议';
    const link = simple && url.pathname.split('/').length === 2 ? url.origin + '/' + name : null;
    return {name,origin:url.origin,link,user};
};
if (typeof module !== 'undefined') module.exports = meetingInfo;
