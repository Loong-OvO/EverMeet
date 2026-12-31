const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {setTimeout:delay} = require('node:timers/promises');

const shown = [];
class Native extends EventEmitter {
    static isSupported() { return true; }
    constructor(options) { super(); this.options = options; }
    show() { shown.push(this); }
    close() { this.closed = true; }
}
async function verify({win,page,wait,shot,size,scenario}) {
    // Deliver fixture roster and ICE events through the real SDK emitter.
    await page(`window.dispatchSdk=(key,...args)=>conference.eventEmitter.emit(sdk.events.conference[key],...args);
        dispatchSdk('CONNECTION_RESTORED');void 0`);
    assert.ok(await page("!document.querySelector('.meeting-notice')"));
    win.hide();
    await wait(()=>!win.isFocused(),'window background');
    await page(`client.notice('private-test-marker');
        window.sampleMember = {getId:()=> 'sample',isHidden:()=>false,getDisplayName:()=> '示例成员',isModerator:()=>false};
        for (const id of ['a','b']) dispatchSdk('USER_JOINED',id,sampleMember);
        dispatchSdk('USER_JOINED','a',sampleMember);void 0`);
    await delay(1120);
    await page(`window.originalRoster = conference.getParticipants;
        conference.getParticipants=()=>[{isModerator:()=>true}];
        dispatchSdk('USER_ROLE_CHANGED','a','moderator');
        dispatchSdk('USER_LEFT','b',sampleMember);void 0`);
    await wait(()=>shown.length===1,'private native summary');
    assert.deepEqual(shown[0].options,{title:'Jitsi Plus',body:'有成员加入会议',silent:true,timeoutType:'default'});
    shown[0].emit('click');
    assert.ok(shown[0].closed);
    win.show();
    await delay(300);
    assert.ok(await page(`(()=>{
        const stack=document.querySelector('.meeting-notices');
        const rect=stack.getBoundingClientRect();
        return innerWidth-rect.right===16 && innerHeight-rect.bottom===84 && rect.width===320
            && stack.textContent.includes('2 人入会') && stack.textContent.includes('主持人已到场')
            && stack.textContent.includes('示例成员 已离会') && stack.textContent.includes('示例成员')
            && stack.getBoundingClientRect().bottom < bar.getBoundingClientRect().top;
    })()`));
    await shot('notice-narrow');
    await size(1024,720);
    await shot('notice-wide');
    await page(`conference.getParticipants=originalRoster;
        dispatchSdk('USER_LEFT','a',sampleMember);
        window.liveTracks = [...local.values()].map(item=>item.track.getTrack());
        dispatchSdk('CONNECTION_INTERRUPTED');
        dispatchSdk('CONNECTION_INTERRUPTED');void 0`);
    await wait(()=>page("!local.size && liveTracks.every(t=>t.readyState==='ended')"),'interrupt release');
    await shot('notice-offline');
    assert.ok(await page("document.querySelector('.meeting-notices').textContent.includes('等待连接')"));
    await page(`dispatchSdk('CONNECTION_RESTORED');dispatchSdk('CONNECTION_RESTORED');void 0`);
    await wait(()=>page("document.querySelector('.meeting-notices').textContent.includes('连接已恢复')"),'restoration');
    assert.ok(await page("joined && !local.size && !$('audio').disabled"));
    assert.equal(scenario.states.filter(e=>e.code==='RESTORED').length,1);
    await shot('notice-restored');
    await delay(2600);
    await page(`const special={...sampleMember,getDisplayName:()=>'<img>\\u202E示例'};
        dispatchSdk('USER_JOINED','single',special);
        dispatchSdk('USER_JOINED','single',special);
        const nonce=crypto.randomUUID();
        conference.getParticipantById=()=>({getProperty:()=>'1:owner:guest:'+nonce});
        dispatchSdk('USER_JOINED','guest',{...special,getProperty:()=> '1:guest:member:'+nonce});
        void 0`);
    await wait(()=>page("document.querySelector('.meeting-notices').textContent.includes('<img>示例 已入会')"),'literal display name');
    assert.ok(await page("!document.querySelector('.meeting-notices img')"));
    await shot('notice-name');
    console.log('SDK_NOTICES_IPC_FAKE_NATIVE_OK');
}
module.exports = {Native,verify};
