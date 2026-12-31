const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const {errors} = require('../sdk/status.cjs');
const limit = 300;
const stages = {
    config:'会议配置', wait:'等待主持人', joined:'已入会', closed:'会话',
    start:'启动', login:'登录窗口', callback:'认证回调', sdk:'会议组件', connect:'连接',
    xmpp:'XMPP 认证', room:'创建会议', lobby:'等候室', join:'入会', media:'媒体',
    exception:'异常', release:'释放资源'
};
const codes = {
    WIN:['Windows'], LINUX:['Linux'], OTHER:['其他平台'],
    BEGIN:['开始'], END:['结束'], OK:['成功'], CANCEL:['已取消'], WAIT:['等待中'],
    MIC_ON:['麦克风已开启'], MIC_OFF:['麦克风已关闭'],
    CAM_ON:['摄像头已开启'], CAM_OFF:['摄像头已关闭'],
    SHARE_ON:['共享已开启'], SHARE_OFF:['共享已停止'],
    TIMEOUT:['超时','检查网络后重试'],
    CONFIG:['站点配置无效','检查会议站点配置'],
    BOSH:['会议传输失败','检查会议服务和代理配置'],
    NETWORK:['网络中断','检查会议服务连接'],
    INVALID:['回调无效','核对登录回调配置'],
    BLOCKED:['跳转受限','核对认证站点和登录方式'],
    AUTH:['认证失败','重新登录并核对账号权限'],
    DENIED:['拒绝入会','请主持人确认入会权限'],
    RESTORED:['连接已恢复'], PERMISSION:['设备权限不足','检查系统授权后重试'],
    DEVICE:['设备不可用','检查系统授权和设备占用'],
    FAILED:['失败','查看前一步状态后重试'],
    UNKNOWN:['未知错误','重试并记录发生时间']
};
// Share the SDK's immutable allowlist. Never use SDK or server strings as labels.
for (const [code,description] of Object.entries(errors)) {
    const [label, ...rest] = description.replace(/。$/, '').split('，');
    codes[code] = [label,rest.join('，') || '检查设置后重试'];
}
const versionPattern = /^\d{1,5}\.\d{1,5}\.\d{1,5}(?:-(?:preview|dev|alpha|beta|rc)\.\d{1,6})?$/;
const validVersion = value => typeof value === 'string' && versionPattern.test(value);
function describe([time,stage,code,version]) {
    const [status,tip] = codes[code];
    return { time, stage:stages[stage], code, status, tip, version };
}

// Decode a previous installation's file through the same allowlist. Never
// forward stored labels, advice, extra fields or exception text.
function restore(file) {
    const stat = fs.lstatSync(file,{throwIfNoEntry:false});
    if (!stat) return { preference:'auto', events:[] };
    if (!stat.isFile() || stat.size > 65536) throw Error();
    const { preference, events } = JSON.parse(fs.readFileSync(file,'utf8'));
    if (!['auto','off','preview','stable'].includes(preference) || !Array.isArray(events)) throw Error();
    const safe = [];
    for (const entry of events.slice(-limit)) {
        if (!Array.isArray(entry)) continue;
        const [time,stage,code,version] = entry;
        if (!Number.isSafeInteger(time) || time < 0 || time > 4102444800000
            || typeof stage !== 'string' || !Object.hasOwn(stages,stage)
            || typeof code !== 'string' || !Object.hasOwn(codes,code)) continue;
        safe.push([time,stage,code,stage === 'start' && validVersion(version) ? version : null]);
    }
    return { preference, events:safe };
}

function create(directory,version,platform,build) {
    const file = path.join(directory,'diagnostics.json');
    // Use package metadata only, never the runtime environment.
    const preview = validVersion(version) && (version.includes('-') || build === 'ci');
    const channel = preview ? 'preview' : 'stable';
    let data, fault = false;
    try { data = restore(file); }
    catch { data = { preference:'off', events:[] }; fault = true; }
    let enabled = data.preference === channel || (data.preference === 'auto' && channel === 'preview');

    function save(next) {
        const temp = file+'.'+randomUUID();
        try {
            fs.writeFileSync(temp,JSON.stringify(next),{flag:'wx',mode:0o600});
            fs.renameSync(temp,file);
            data = next;
            fault = false;
            return true;
        } catch {
            try { fs.unlinkSync(temp); } catch { /* unavailable */ }
            fault = true;
            return false;
        }
    }
    function record(stage,code) {
        if (!enabled) return;
        if (typeof stage !== 'string' || !Object.hasOwn(stages,stage)) stage = 'exception';
        if (typeof code !== 'string' || !Object.hasOwn(codes,code) || stage === 'exception') code = 'UNKNOWN';
        const entry = [Date.now(),stage,code,stage === 'start' && validVersion(version) ? version : null];
        save({preference:data.preference,events:[...data.events,entry].slice(-limit)});
    }
    function startup() {
        record('start',platform === 'win32' ? 'WIN' : platform === 'linux' ? 'LINUX' : 'OTHER');
    }
    startup();

    function action(command) {
        if (command === 'disable') {
            enabled = false;
            save({...data,preference:'off'});
        } else if (command === 'enable' && !enabled) {
            enabled = save({...data,preference:channel});
            if (enabled) startup();
        } else if (command === 'clear') {
            save({preference:enabled ? data.preference : 'off',events:[]});
        } else if (command !== 'view' && command !== 'export') return null;
        const rows = enabled ? data.events.map(describe).reverse() : [];
        const result = {enabled,fault,rows};
        if (rows.length && command === 'export') result.report = JSON.stringify(rows,null,2);
        return result;
    }
    return {record, action};
}

function trusted(panel,event,home) {
    return !panel.isDestroyed() && event.sender === panel.webContents && event.senderFrame
        && event.senderFrame === panel.webContents.mainFrame && event.senderFrame.url === home;
}

module.exports = { create, limit, trusted };
