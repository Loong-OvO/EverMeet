// Only fixed identifiers can cross into status reporting. No SDK details,
// addresses, server responses or participant data.
const errors = Object.freeze({
    CONFIG:'无法读取会议配置，请检查站点和网络。',
    LOGIN:'登录失败，请检查登录服务是否支持独立窗口。',
    LOGIN_DENIED:'登录未获授权，请重新登录或改用访客。',
    CALLBACK:'登录返回信息与本次请求不符，请重新登录。',
    EXPIRED:'登录已过期，请重新登录。',
    SDK:'会议组件未能启动，请重启应用。',
    CONNECT:'信令连接失败，请检查站点和网络后重试。',
    BOSH_HTTP:'信令服务响应异常，请稍后重试。',
    BOSH_DENIED:'信令服务拒绝访问，请核对站点和入会身份。',
    BOSH_RESPONSE:'无法识别信令响应，请检查站点。',
    BOSH_REQUEST:'连接会话不匹配，请重新入会。',
    AUTH:'会议服务未通过身份验证，请核对入会方式后重试。',
    FOCUS_SCOPE:'建会请求与本次授权不符，请重新登录。',
    FOCUS_AUTH:'未获准创建会议，请核对主持人身份后重试。',
    FOCUS:'无法建立会议，请稍后重试。',
    LOBBY:'会议启用了大厅或成员限制，请使用旧版网页申请加入。',
    PASSWORD:'会议需要密码，请使用旧版网页加入。',
    DENIED:'会议拒绝加入，请联系主持人。',
    FULL:'会议人数已满，请稍后重试。',
    ENDED:'会议已结束，请联系主持人。',
    JOIN:'入会失败，请确认房间和入会方式后重试。',
    KICKED:'你已被移出会议，请联系主持人。',
    LOST:'会议连接中断，请检查网络后重新入会。',
    MEDIA:'媒体连接失败，请检查网络后重新入会。',
    WAIT_TIMEOUT:'等待已超时，请重新加入会议。',
    CONNECT_TIMEOUT:'连接超时，请检查网络后重试。',
    JOIN_TIMEOUT:'入会超时，请稍后重试。'
});

function lifecycle(observe=()=>{},schedule=setTimeout,clear=clearTimeout) {
    let stage, deadline, limit;
    function emit(code='OK') {
        try { observe({stage,code}); } catch { /* observers never own the session */ }
    }
    function step(next,fail) {
        if (stage === 'closed' || next === stage) return;
        if (!['config','login','callback','sdk','connect','xmpp','room','join','wait','joined'].includes(next)) return;
        clear(deadline);
        stage = next;
        emit(next === 'joined' ? 'OK' : next === 'wait' ? 'WAIT' : 'BEGIN');
        if (next === 'wait') limit = schedule(()=>fail('WAIT_TIMEOUT'),30*60*1000);
        if (next === 'joined') clear(limit);
        if (['sdk','connect','xmpp','room','join'].includes(next)) {
            deadline = schedule(()=>fail(['room','join'].includes(next) ? 'JOIN_TIMEOUT' : 'CONNECT_TIMEOUT'),45000);
        }
    }
    function end(code) {
        clear(deadline);
        clear(limit);
        if (stage === 'closed') return;
        if (typeof code === 'string' && Object.hasOwn(errors,code)) emit(code);
        stage = 'closed';
        emit('END');
    }
    function media(code) {
        if (stage !== 'joined' || !['MIC_ON','MIC_OFF','CAM_ON','CAM_OFF','DEVICE','PERMISSION','NETWORK','RESTORED'].includes(code)) return;
        try { observe({stage:'media',code}); } catch { /* optional diagnostics */ }
    }
    return {step,end,media};
}
module.exports = { errors,lifecycle };
