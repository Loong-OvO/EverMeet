const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');

module.exports=async function({view,page,js,wait,click,key,shot,size,scenario}){
    let address='',occupant='',pending='',publicCount=0,privateCount=0;
    const presence=(id,left=false)=>'<presence xmlns="jabber:client" from="'+address+'/'+id+'"'+(left?' type="unavailable"':'')+'>'+
        '<x xmlns="http://jabber.org/protocol/muc#user"><item role="participant" affiliation="member" jid="'+id+'@meet.invalid/test"/></x>'+
        '<nick xmlns="http://jabber.org/protocol/nick">小林</nick></presence>';
    scenario.route=(xml,jid,guest)=>{
        assert.ok(!guest);
        const from=xml.match(/<presence [^>]*to="([^"]+@conference.meet.invalid)\//)?.[1];
        if(from&&!address){
            address=from;
            occupant=xml.match(/<presence [^>]*to="([^"]+@conference.meet.invalid\/[^"]+)"/)[1];
            pending+=presence('alice')+presence('bob');
        }
        for(const stanza of xml.match(/<message [^>]+>[\s\S]*?<\/message>/g)||[]){
            const id=stanza.match(/ id="([a-f0-9-]+)"/)?.[1];
            if(!id||!stanza.includes('<body>'))continue;
            if(stanza.includes('type="groupchat"')){
                publicCount++;
                pending+=stanza.replace(/ to="[^"]+"/,' from="'+occupant+'"').repeat(2);
            }else if(stanza.includes('type="chat"')&&stanza.includes('to="'+address+'/alice"'))privateCount++;
        }
        const result=pending;
        pending='';
        return result;
    };
    await click('joinNow');
    if(await js("$('trust').open"))await click('trustNow');
    await wait(async()=>view()&&!view().isLoading()&&await page("typeof joined!=='undefined' && joined && !$('chatButton').hidden"),'joined');
    const wc=view();
    const tap=id=>click(id,wc);
    const check=async (expr,label)=>assert.ok(await page(expr),label);
    const until=(expr,label)=>wait(()=>page(expr),label);
    const text=value=>wc.insertText(value);
    await until("conference.getParticipants().length===2",'participants');
    await tap('chatButton');
    await until("$('chatPeer').options.length===3",'contacts');
    await tap('chatEdit');
    await text('今晚测试');
    await page(`$('chatEdit').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}));void 0`);
    await check("!!$('chatEdit').textContent && !document.querySelector('article')",'IME');
    wc.selectAll();
    await tap('chat-strong');
    await check("!!$('chatEdit').querySelector('strong')",'rich text');
    await key(wc,'Enter');
    await wait(()=>publicCount===1,'public stanza');
    await delay(800);
    await shot('chat-echo',wc);
    await until("document.querySelector('.ownMessage small')?.textContent.includes('回声')",'server echo');
    await check("document.querySelectorAll('article').length===1 && !!document.querySelector('.chatText strong')",'echo dedup');
    const inbound=(type,id,body)=>'<message xmlns="jabber:client" from="'+address+'/alice" type="'+type+'" id="'+id+'"><body>'+body+'</body></message>';
    pending+=inbound('groupchat','m1','&lt;img src=x&gt; **议程**')+inbound('groupchat','m2','&lt;img src=x&gt; **议程**')+
        inbound('chat','p1','仅私聊').repeat(2);
    await delay(950);
    await shot("chat-inbound",wc);
    await until("document.querySelectorAll('article').length===3 && $('chatButton').textContent==='1'",'inbound and unread');
    await check("!document.querySelector('.chatText img') && !$('chatPanel').innerText.includes('仅私聊')",'plain and private');
    await page(`window.addEventListener('copy',event=>{
        event.preventDefault();
        window.copyVerified=event.clipboardData.getData('text/plain')==='**今晚测试**';
    },{once:true});
    document.querySelector('.ownMessage button').id='copyFirst';void 0`);
    await tap('copyFirst');
    await check("window.copyVerified",'copy raw markdown');
    await tap('chatEdit');
    await page(`const pasted=new DataTransfer();
        pasted.setData('text/html','<img src=x>');
        pasted.setData('text/plain','群聊草稿');
        $('chatEdit').dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:pasted}));void 0`);
    await check("!$('chatEdit').querySelector('img') && $('chatEdit').textContent==='群聊草稿'",'plain paste');
    for(const type of ['keyDown','keyUp'])wc.sendInputEvent({type,keyCode:'Enter',modifiers:['shift']});
    await delay(120);
    await text('换行');
    await tap('chatRaw');
    await check("$('chatEdit').innerText.includes('换行') && $('chatEdit').innerText.includes('\\n')",'newline');
    await tap('chatRaw');
    await shot('chat-wide',wc);

    const choose=async index=>{
        await page(`$('chatPeer').selectedIndex=${index};$('chatPeer').dispatchEvent(new Event('change',{bubbles:true}));void 0`);
        await delay(110);
    };
    await choose(1);
    await check("!$('chatEdit').textContent && document.querySelector('.chatLog').innerText.includes('仅私聊')",'private inbox');
    await tap('chatEdit');
    await text('确认');
    await tap('chatSend');
    await wait(()=>privateCount===1,'private stanza');
    await tap('chatEdit');
    await text('私聊草稿');
    await choose(0);
    await check("$('chatEdit').textContent.startsWith('群聊草稿')",'draft separation');
    await choose(1);
    await size(400,500);
    await shot('chat-private',wc);
    pending+=presence('alice',true);
    await until("$('chatSend').disabled && !!document.querySelector('.chatWarning')",'target left');
    pending+=presence('alice');
    await until("$('chatPeer').options.length===4",'new identity');
    await check("$('chatSend').disabled && $('chatEdit').textContent==='私聊草稿'",'no retarget');
    await choose(0);
    await page("conference.eventEmitter.emit(sdk.events.conference.PERMISSIONS_RECEIVED,{'send-groupchat':'false'});void 0");
    await until("$('chatSend').disabled",'revocation');
    await page("conference.eventEmitter.emit(sdk.events.conference.PERMISSIONS_RECEIVED,{'send-groupchat':'true'});void 0");
    await until("!$('chatSend').disabled",'permission restored');
    await page(`window.sendOriginal=conference.sendTextMessage;
        conference.sendTextMessage=()=>{throw Error('fixture');};void 0`);
    await tap('chatSend');
    await check("!!document.querySelector('.chatWarning') && $('chatEdit').textContent.includes('换行')",'failed draft');
    await page(`conference.sendTextMessage=window.sendOriginal;
        window.emitChat=(i,text)=>conference.eventEmitter.emit(sdk.events.conference.MESSAGE_RECEIVED,'bob',text,null,'',false,'line-'+i);
        for(let i=0;i<25;i++)window.emitChat(i,'消息 '+i);void 0`);
    await delay(200);
    await page("document.querySelector('.chatLog').scrollTop=0;void 0");
    await until("!!$('chatLatest')",'scroll away');
    await page("emitChat(30,'https://sample.invalid/?token=synthetic');void 0");
    await until("$('chatLatest').textContent.includes('1')",'unread while scrolled');
    await tap('chatLatest');
    await page("document.querySelector('article:last-child button').click();void 0");
    await until("document.querySelector('article:last-child').textContent.includes('不可复制')",'sensitive copy blocked');
    await tap('chatClear');
    await tap('clearAll');
    await check("!document.querySelector('article') && !$('chatButton').textContent",'clear');
    await tap('chatClose');
    await size(748,600);
    await key(wc,'C');
    await until("!!$('chatPanel')",'chat shortcut');
    await check("['exit','mixButton','audio','video'].every(id=>$(id).getBoundingClientRect().right<=$('chatPanel').getBoundingClientRect().left)",'toolbar inside meeting');
    await shot('chat-compact',wc);
    await key(wc,'Escape');
    await until("!$('chatPanel')",'chat dismissed');
    await tap('exit');
    await wait(()=>!view(),'exit');
    await click('debug');
    await wait(()=>js("!$('diagExport').disabled"),'export');
    await click('diagExport');
    const name=await js("$('diagStatus').textContent.split(' ').at(-1)");
    assert.ok(/^EverMeet-\d+\.jsonl$/.test(name));
    const report=require('node:fs').readFileSync(require('node:path').join(process.env.EVERMEET_UI_SHOTS,name),'utf8');
    assert.ok(report.includes('Meeting controls mounted') && !/小林|小禾|仅私聊|群聊草稿|议程|alice|Study|[.]invalid|https?:|fixture|jwt|cookie|eyJ|<message/i.test(report));
    assert.equal(publicCount,1);
    console.log('CHAT_SDK_OK');
};
