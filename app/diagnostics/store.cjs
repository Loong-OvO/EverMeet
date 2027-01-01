const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const {errors} = require('../sdk/status.cjs');
const {detail,literal}=require('./messages.cjs');
const limit = 300;
const stages = {
    config:'会议配置', wait:'等待主持人', joined:'已入会', closed:'会话',
    start:'启动', login:'登录窗口', callback:'认证回调', sdk:'会议组件', connect:'连接',
    xmpp:'XMPP 认证', room:'创建会议', lobby:'等候室', join:'入会', media:'媒体',
    exception:'异常', release:'释放资源',
    portal:'画面选择', sound:'系统声音', guest:'共享连接', binding:'身份绑定', share:'共享',
    bridge:'桥订阅', publish:'发送轨', rtc:'WebRTC', ice:'ICE', bosh:'BOSH', recovery:'重连',
    conference:'会议事件', renderer:'渲染进程', console:'本地控制台', engine:'会议 SDK',
    ending:'结束原因', main:'主进程', helper:'辅助程序'
};
const codes = {
    LOG:['控制台'],NATIVE_ERROR:['原生音频异常'],STOP_REASON:['停止共享原因'],INBOUND:['入站统计'],
    INVALID_STATE:['InvalidStateError','检查采集轨是否已停止'], UNSUPPORTED:['NotSupportedError'],
    OPERATION:['OperationError'], SIGNATURE:['TypeError'], TRACK_SCOPE:['InvalidAccessError'],
    STALE:['过期请求已丢弃'], WAIT_CHANNEL:['发送未就绪','检查转发服务和网络'],
    PUBLISH_TIMEOUT:['发送轨建立超时'], DROP_ONLY:['画面继续共享'],
    GUEST_REJECTED:['共享成员未获准入会'], GUEST_KICKED:['共享成员被移出会议'],
    GUEST_AUTH:['共享成员需要登录'], SHARE_P2P:['共享连接进入直连'], BIND_LOST:['共享成员身份失效'],
    APPIMAGE:['Linux AppImage'], NATIVE:['Linux 本地安装'],
    GUEST_RETRY:['共享信令请求待重试'], GUEST_RECOVERED:['共享信令请求重试成功'],
    GUEST_POST:['共享信令请求失败'], BRIDGE_WAIT:['等待桥通道'],
    RESTART_PICKER:['上次选屏仍在进行'],
    PROTOCOL_ERROR:['辅助进程返回的格式不符'], CAPTURE_LOST:['画面输入已停止'],
    RAW_EXPIRED:['采集轨已失效'],
    PICKER:['请求选屏'], PICKER_WAYLAND:['请求系统选屏'], SELECTED:['已获得来源'],
    UNMAPPED:['来源不明确'], EMPTY:['未返回来源'], PICKER_FAILED:['无法取得来源','检查桌面门户及屏幕共享服务'],
    CONSENT:['已确认本次共享'], SUPPLIED:['已提交所选画面'], TRACK_LIVE:['视频轨已打开'],
    NO_TRACK:['无法建立视频轨'], SURFACE:['画面来源校验失败'], CONSTRAINT:['画质约束失败'],
    NOT_ALLOWED:['系统未放行'], NOT_READABLE:['无法读取所选画面'],
    ISOLATION:['无法继续验证声音隔离'], NO_SOURCE:['未发现可信播放来源'],
    PW_SCAN:['已检查播放来源'], PW_SELF:['仅会议回放'], PW_VIRTUAL:['虚拟播放路由'],
    PW_APP:['兼容应用播放'], PW_MIX:['已确认输出混音'], PROXY:['兼容播放需确认'], ISOLATED:['已验证排除'], PCM_LIVE:['音频通道已响应'],
    COMBINED:['画面和声音'], SCREEN_ONLY:['仅画面'], AUDIO_ONLY:['仅声音'], AUDIO_LOST:['系统声已停止'],
    HALTED:['采集已中止'], REQUESTED:['请求停止接收'], APPLIED:['已发出停收约束'], RECEIVING:['仍有入站媒体'],
    ADD_VIDEO:['添加画面'], ADD_AUDIO:['添加声音'], VIDEO_READY:['画面已添加'], AUDIO_READY:['声音已添加'],
    INTERRUPTED:['暂时中断'], TERMINAL:['连接已断开'], RETIRED:['已释放旧传输'], AUTO:['自动重试'], MANUAL:['手动重试'],
    DISCONNECTED:['已断开'], TRANSIENT:['请求失败，交由组件重试'], LEFT:['会议连接已离开'],
    USER_EXIT:['主动退出'], SWITCHED:['身份切换'], CANCELLED:['已取消'], REVOKED:['信任已撤销'],
    WINDOW:['窗口关闭'], HUNG:['窗口繁忙'], CRASH:['进程意外结束'],
    PAGE_ERROR:['本地页面错误'], PAGE_WARN:['本地页面警告'], JS_ERROR:['脚本异常'],
    UNHANDLED:['未处理的异步异常'], SDK_ERROR:['组件报告错误'], ICE_FAIL:['媒体通道失败'],
    PORT_ERROR:['消息通道断开'], DISPOSED:['资源已释放'],
    HELPER_STARTED:['辅助程序已启动'], HELPER_FAILED:['辅助程序已退出'],
    REQUEST_FAILED:['信令请求失败'], MUTED:['轨道静音'], TRACK_LOST:['轨道已关闭'],
    FAILED_STATS:['发送状态不可读'], SENDING:['RTP 发送字节增加'], NO_SENDER:['等待发送通道'],
    ISOLATION_LOST:['隔离失效'], REJECTED:['会议拒绝共享成员'], STARTED:['会话已建立'],
    ACTIVE:['已连接'], WINDOW_GONE:['渲染进程已退出'], NO_PROGRESS:['发送字节未增长'],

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
const kinds = ['main','renderer','sdk','guest','host','visitor','helper','capture','console','panel','viewer'];
const shortHash = /^[0-9a-f]{40}$/;
const sanitizedMeta = (meta={})=>{
    const ci = meta.plusBuild==='ci';
    const sha = ci && typeof meta.plusCommit==='string' && shortHash.test(meta.plusCommit) ? meta.plusCommit : '';
    const time = ci && typeof meta.plusBuildTime==='string' && /^20\d{2}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(meta.plusBuildTime)
        && Number.isFinite(Date.parse(meta.plusBuildTime)) ? meta.plusBuildTime : '';
    const channel = ci && ['dev','main','release'].includes(meta.plusBranch) ? meta.plusBranch : '';
    const preview = ci && meta.plusChannel==='preview';
    if (ci && meta.plusChannel==='stable') return {build:'stable',sha,channel,time};
    return {build:preview?'preview':ci?'ci':'local',sha,channel,time};
};
const validVersion = value => typeof value === 'string' && versionPattern.test(value);
function describe([time,stage,code,version,component,session,role,end,location,message,attempt,priority]) {
    const [status,tip] = codes[code];
    const level = priority || (['NATIVE_ERROR','UNKNOWN','FAILED','CRASH','JS_ERROR','UNHANDLED','PAGE_ERROR','SDK_ERROR','DENIED','AUTH','EXPIRED','PICKER_FAILED','BOSH_DENIED','NO_TRACK','KICKED'].includes(code)
        ? 'error' : ['NETWORK','TRANSIENT','HALTED','INTERRUPTED','PAGE_WARN','HUNG','ISOLATION','NO_SOURCE','PROXY','NO_PROGRESS','AUDIO_LOST'].includes(code)
            ? 'warn' : ['console','portal','bridge','rtc','helper'].includes(stage)?'debug':'info');
    return { time, stage:stages[stage], code, status:stage==='helper'&&code==='NATIVE'?'进程排除采集':status, tip, version, component, session, role,
        level, message:message||undefined,attempt:attempt||undefined, endReason:end || undefined, stack:location || undefined };
}

// Decode a previous installation's file through the same allowlist. Never
// forward stored labels, advice, extra fields or exception text.
function safeStack(value) {
    if(typeof value!=='string'||value.length>96)return null;
    const frames=value.split(' > ');
    return frames.length<=3 && frames.every(frame=>
        /^(?:renderer|share|call|host|rtc|capture|display-preload|main|sdk|pipewire|preload|vendor|viewer|ui|home|audio|meeting|watch):[1-9]\d{0,5}(?::\d{1,7})?$/.test(frame))
        ? value:null;
}
function fields(component,session,role,end,location) {
    return [
        kinds.includes(component)?component:'main',
        Number.isSafeInteger(session) && session>0 && session<=999999?session:0,
        ['guest','host','visitor','app','pending','share'].includes(role)?role:'app',
        typeof end==='string' && Object.hasOwn(codes,end)?end:null,
        safeStack(location)
    ];
}
function extra(stage,message,attempt,priority){
    return [detail(stage,message)||literal(message),Number.isSafeInteger(attempt)&&attempt>0&&attempt<=999999?attempt:0,
        ['debug','info','warn','error'].includes(priority)?priority:null];
}
function restore(file) {
    const stat = fs.lstatSync(file,{throwIfNoEntry:false});
    if (!stat) return { preference:'auto', events:[] };
    if (!stat.isFile() || stat.size > 262144) throw Error();
    const { preference, events } = JSON.parse(fs.readFileSync(file,'utf8'));
    if (!['auto','off','preview','stable'].includes(preference) || !Array.isArray(events)) throw Error();
    const safe = [];
    for (const entry of events.slice(-limit)) {
        if (!Array.isArray(entry)) continue;
        const [time,stage,code,version] = entry;
        if (!Number.isSafeInteger(time) || time < 0 || time > 4102444800000
            || typeof stage !== 'string' || !Object.hasOwn(stages,stage)
            || typeof code !== 'string' || !Object.hasOwn(codes,code)) continue;
        safe.push([time,stage,code,stage === 'start' && validVersion(version) ? version : null,...fields(...entry.slice(4,9)),...extra(stage,entry[9],entry[10],entry[11])]);
    }
    return { preference, events:safe };
}

function create(directory,version,platform,build,meta={},write=null) {
    const info = sanitizedMeta(meta);
    const label = info.sha && info.build==='ci' ? 'DEV-'+info.sha.slice(0,7) : validVersion(version)?version:'';
    const bucket = new Map();
    let writing = false;
    const file = path.join(directory,'diagnostics.json');
    // Use package metadata only, never the runtime environment.
    const preview = validVersion(version) && (version.includes('-') || (build === 'ci' && info.build!=='stable') || info.build==='ci');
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
    function record(stage,code,component,session,role,end,location,message,attempt,priority) {
        if (!enabled || writing) return;
        if (typeof stage !== 'string' || !Object.hasOwn(stages,stage)) stage = 'exception';
        if (typeof code !== 'string' || !Object.hasOwn(codes,code) || stage === 'exception') code = 'UNKNOWN';
        const now = Date.now();
        const extraFields=extra(stage,message,attempt,priority);
        const consoleEvent=code==='LOG';
        const key = stage+' '+code+' '+(kinds.includes(component)?component:'main')+(consoleEvent?' '+(literal(extraFields[0])||'')+' '+(extraFields[2]||''):'');
        if (consoleEvent||['console','renderer','exception','engine','rtc','bridge','helper'].includes(stage)) {
            const window = bucket.get(key);
            if (window && now-window.time<5000) {
                if (++window.count>(consoleEvent?1:20)) return;
            } else bucket.set(key,{time:now,count:1});
        }
        const entry = [now,stage,code,stage === 'start' && validVersion(version) ? version : null,
            ...fields(component,session,role,end,location),...extraFields];
        writing = true;
        try {
            save({preference:data.preference,events:[...data.events,entry].slice(-limit)});
            if (write) write(describe(entry));
        } catch { /* terminal diagnostics are optional */ }
        finally { writing=false; }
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
            bucket.clear();
            save({preference:enabled ? data.preference : 'off',events:[]});
        } else if (command !== 'view' && command !== 'export') return null;
        const rows = enabled ? data.events.map(describe).sort((a,b)=>a.time-b.time) : [];
        const result = {enabled,fault,rows};
        if (rows.length && command === 'export') {
            const header={build:info,version:validVersion(version)?version:null,format:1};
            result.report=[header,...rows].map(row=>JSON.stringify(row)).join('\n')+'\n';
        }
        return result;
    }
    return {record, action,label,get enabled(){return enabled;}};
}

function trusted(panel,event,home) {
    return !panel.isDestroyed() && event.sender === panel.webContents && event.senderFrame
        && event.senderFrame === panel.webContents.mainFrame && event.senderFrame.url === home;
}

module.exports = { create, limit, trusted };
