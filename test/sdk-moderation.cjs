const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');

// Real MUC role changes and outbound IQs. No actual device, focus or lobby service.
module.exports=async function({view,page,js,wait,click,key,shot,size,scenario}){
    let address='',occupant='',queue='',muted=0,grants=0,kicks=0;
    function presence(id,role='participant',extra=''){
        const from=id?address+'/'+id:occupant;
        const jid=id?id+'@meet.invalid/test':'sample@meet.invalid/12345678';
        return '<presence xmlns="jabber:client" from="'+from+'"'+(role==='none'?' type="unavailable"':'')+'>'+
            '<x xmlns="http://jabber.org/protocol/muc#user"><item role="'+role+'" affiliation="member" jid="'+jid+'"/>'+
            (id?'':'<status code="110"/>')+'</x><nick xmlns="http://jabber.org/protocol/nick">'+(id?'小林':'小禾')+'</nick>'+extra+'</presence>';
    }
    scenario.route=xml=>{
        const match=xml.match(/<presence [^>]*to="([^"]+@conference.meet.invalid\/[^"]+)"/);
        if(match&&!address){
            occupant=match[1];
            address=occupant.split('/')[0];
            queue+=presence('alice')+presence('bob')+presence('aux','participant',
                '<jitsi_participant_plusShare>1:guest:sample:fixture</jitsi_participant_plusShare>');
        }
        if(xml.includes('<mute ')&&xml.includes('/alice"')&&xml.includes('>true</mute>'))muted++;
        if(xml.includes('affiliation="owner"')&&xml.includes('alice@meet.invalid'))grants++;
        if(xml.includes('nick="bob"')&&xml.includes('role="none"'))kicks++;
        const result=queue;
        queue='';
        return result;
    };
    await click('joinNow');
    if(await js("$('trust').open"))await click('trustNow');
    await wait(async()=>view()&&!view().isLoading()&&await page("typeof joined!=='undefined' && joined && conference.getParticipants().length===3"),'joined');
    const wc=view();
    const tap=id=>click(id,wc);
    const until=(expr,label)=>wait(()=>page(expr),label);
    const check=async(expr,label)=>assert.ok(await page(expr),label);
    const choose=async (action,index=0)=>{
        await page(`document.querySelectorAll('[data-action="${action}"]')[${index}].id='chooseHost';void 0`);
        await page("$('chooseHost').scrollIntoView({block:'center'});void 0");
        await delay(190);
        await tap('chooseHost');
        await until("$('hostConfirm')?.open",'confirm');
        await page("$('chooseHost')?.removeAttribute('id');void 0");
    };
    await tap('mixButton');
    await check("!$('hostPanel')",'ordinary user');
    queue+=presence('','moderator');
    await until("!!$('hostPanel')",'promotion');
    await check("document.querySelectorAll('[data-action=remove]').length===3 && !$('hostLobby')",'unverified claim cannot evade moderation');
    const nonce='00000000-0000-4000-8000-000000000001';
    queue+=presence('bob','participant','<jitsi_participant_plusShare>1:owner:aux:'+nonce+'</jitsi_participant_plusShare>')+
        presence('aux','participant','<jitsi_participant_plusShare>1:guest:bob:'+nonce+'</jitsi_participant_plusShare>');
    await until("document.querySelectorAll('[data-action=remove]').length===2",'verified share excluded');
    await choose('remove',1);
    await check("$('hostConfirm').innerText.includes('#') && document.activeElement.id==='hostCancel'",'safe default');
    await shot('host-confirm',wc);
    queue+=presence('','participant');
    await until("!$('hostPanel')&&!$('hostConfirm')",'role revoked');
    await key(wc,'Enter');
    assert.equal(kicks,0);
    queue+=presence('','moderator');
    await until("!!$('hostPanel')",'re-promoted');
    await choose('remove',1);
    queue+=presence('bob','none')+presence('bob');
    await until("!$('hostConfirm') && conference.getParticipantById('bob')!==undefined",'stale occupant');
    assert.equal(kicks,0);
    await until("document.querySelectorAll('[data-action=remove]').length===3",'stale binding invalidated');
    queue+=presence('aux','none');
    await until("document.querySelectorAll('[data-action=remove]').length===2",'share left');
    // The synthetic participant has no real microphone. Simulate only the live mute state.
    await page(`window.alice=conference.getParticipantById('alice');
        alice.isAudioMuted=()=>false;
        window.emitHost=(key,...args)=>conference.eventEmitter.emit(sdk.events.conference[key],...args);
        emitHost('USER_ROLE_CHANGED','alice','participant');void 0`);
    await until("!!document.querySelector('[data-action=mute]')",'mute');
    await choose('mute');
    await tap('hostApply');
    await wait(()=>muted===1,'mute IQ');
    await page("alice.isAudioMuted=()=>true;emitHost('USER_ROLE_CHANGED','alice','participant');void 0");
    await until("!document.querySelector('[data-action=mute]')",'mute observed');
    await choose('grant');
    await tap('hostApply');
    await wait(()=>grants===1,'grant IQ');
    await check("!alice.isModerator() && !!document.querySelector('[data-action=grant]:disabled')",'no optimistic grant');
    queue+=presence('alice','moderator');
    await until("alice.isModerator() && !document.querySelector('[data-action=remove]:disabled')",'grant observed');
    await check("Array.from(document.querySelectorAll('.member .badges')).filter(el=>el.innerText.includes('主持人')).length===2",'live roles');
    await shot('host-members',wc);
    await choose('remove',1);
    await tap('hostApply');
    await wait(()=>kicks===1,'kick IQ');
    queue+=presence('bob','none');
    await until("!conference.getParticipantById('bob')",'removed');
    await size(400,510);
    await page(`conference.isLobbySupported=()=>true;
        conference.enableLobby=()=>Promise.reject(Error('fixture'));
        emitHost('USER_ROLE_CHANGED',conference.myUserId(),'moderator');void 0`);
    await tap('hostLobby');
    await tap('hostApply');
    await until("$('hostPanel').innerText.includes('拒绝')",'rejected lobby');
    await page(`window.decisions=[];
        conference.isMembersOnly=()=>true;
        conference.lobbyApproveAccess=id=>decisions.push('allow-'+id);
        conference.lobbyDenyAccess=id=>decisions.push('deny-'+id);
        emitHost('MEMBERS_ONLY_CHANGED',true);
        emitHost('LOBBY_USER_JOINED','one','小叶');
        emitHost('LOBBY_USER_JOINED','two','小叶');void 0`);
    await shot('host-lobby',wc);
    await choose('allow');
    await page("emitHost('LOBBY_USER_LEFT','one');emitHost('LOBBY_USER_JOINED','one','小叶');void 0");
    await until("!$('hostConfirm') && !decisions.length",'stale admission');
    await choose('allow');
    await tap('hostApply');
    await check("decisions.join()==='allow-two'",'approve');
    await page("emitHost('LOBBY_USER_LEFT','two');void 0");
    await choose('deny');
    await tap('hostApply');
    await check("decisions.join()==='allow-two,deny-one'",'deny');
    await page("emitHost('LOBBY_USER_LEFT','one');conference.disableLobby=()=>{window.disableCalled=true;};void 0");
    await tap('hostLobby');
    await tap('hostApply');
    await check("window.disableCalled && $('hostLobby').disabled && $('hostLobby').textContent.includes('关闭')",'no optimistic disable');
    await delay(10200);
    await check("$('hostPanel').innerText.includes('未收到确认') && !$('hostLobby').disabled",'unconfirmed timeout');
    await page("conference.isMembersOnly=()=>false;emitHost('MEMBERS_ONLY_CHANGED',false);void 0");
    await until("$('hostLobby').textContent.includes('开启') && !$('hostPanel').innerText.includes('未收到确认')",'late state update');
    await choose('remove');
    await page("meetingUI.pauseRoom();void 0");
    await until("!$('hostConfirm') && !$('hostPanel') && $('chatButton').disabled",'interrupted');
    await page(`meetingUI.resumeRoom();meetingUI.pauseRoom();meetingUI.resumeRoom();
        conference.isMembersOnly=()=>true;
        emitHost('MEMBERS_ONLY_CHANGED',true);
        emitHost('LOBBY_USER_JOINED','later','小林');
        emitHost('MESSAGE_RECEIVED','alice','重连',null,'',false);void 0`);
    await until("!!$('hostPanel') && $('chatButton').textContent==='1' && !$('chatButton').disabled",'resume');
    await check("!$('hostConfirm') && document.querySelectorAll('[data-action=allow]').length===1",'no stale confirmation');
    assert.equal(kicks,1);
    await tap('mixClose');
    await tap('exit');
    await wait(()=>!view(),'exit');
    console.log('MODERATION_IQ_OK LOBBY_SIMULATED_OK');
};
