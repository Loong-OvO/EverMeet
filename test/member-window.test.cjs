const path=require('node:path');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {authorize}=require('../app/sdk/member-window.cjs');
test('only commands from the current local member window and generation pass',()=>{
    const url=require('node:url').pathToFileURL(require('node:path').resolve(__dirname,'../app/members.html')).href;
    const page={mainFrame:{url},getURL:()=>url,isDestroyed:()=>false};
    const event={sender:page,senderFrame:page.mainFrame};
    const allow=(e=event,id='current',action='audioOff')=>authorize(e,page,'current',id,action);
    assert.ok(allow());
    assert.ok(allow(event,'current','ready'));
    assert.ok(!allow(event,'old','ready'));
    assert.ok(!allow({...event,senderFrame:{url}},'current','ready'));
    assert.ok(!allow(event,'old'));
    assert.ok(!allow(event,'current','share'));
    assert.ok(!allow(event,'current',{}));
    assert.ok(!allow({...event,sender:{}}));
    assert.ok(!allow({...event,senderFrame:{url}}));
    page.mainFrame.url='https://other.invalid/';
    assert.ok(!allow());
    page.isDestroyed=()=>true;
    assert.ok(!allow());
});

test('only requested video is cloned, old generations and arbitrary port data cannot drive devices',async()=>{
    const fs=require('node:fs'),vm=require('node:vm');
    let connect,command,user,opened,closed=0,devices=0,snapshot;
    const el={setAttribute(){},close(){}};
    const context={
        $:()=>el, window:{addEventListener:(_name,fn)=>{connect=fn;},removeEventListener(){},controls:{audio(){devices++;}}},
        document:{documentElement:{lang:'zh-CN'}},location:{origin:'https://sdk.invalid'},
        client:{view:fn=>{command=fn;},members:async(id,open)=>{if(open)opened=id;else closed++;return true;}},
        crypto:{randomUUID:()=>String(++user)},performance,joined:true,detached:false,interrupted:false,staged:false,closed:false,
        sdk:{events:{conference:{}}},local:new Map(),conference:{},setInterval(){},clearInterval(){},clearTimeout(){},
        MediaStreamTrackProcessor:class {readable={getReader:()=>({cancel:async()=>{},read:()=>new Promise(()=>{})})};}
    };
    user=0;
    const code=fs.readFileSync(path.resolve(__dirname,'../app/sdk/member-stream.js'),'utf8');
    const member=vm.runInNewContext(code+'\nmemberWindow(()=>{},()=>{})',context);
    await el.onclick({isTrusted:false});
    assert.equal(opened,undefined);
    let stopped=0;
    member.update([{box:{},id:'private',name:'Example',video:{readyState:'live',clone:()=>({stop(){stopped++;}})},sourceName:'item-v0'}]);
    await el.onclick({isTrusted:true});
    const port={postMessage:data=>{snapshot=data;},close(){},addEventListener(){}};
    const attach=id=>connect({origin:context.location.origin,source:context.window,data:{type:'member-stream',id},ports:[port]});
    attach('old');
    assert.equal(snapshot,undefined);
    attach(opened);
    assert.doesNotMatch(JSON.stringify(snapshot),/private|item-v0/);
    const {revision,people}=snapshot;
    const ask=ids=>port.onmessage({data:{ids,revision}});
    ask([people[0].source]);
    assert.ok(member.shows('item-v0'));
    command('members',{id:'old',action:'audioOn'});
    command('members',{id:opened,action:'share'});
    assert.equal(devices,0);
    command('members',{id:opened,action:'hide'});
    assert.equal(stopped,1);
    assert.ok(!member.shows('item-v0'));
    command('members',{id:opened,action:'show'});
    port.onmessage({data:{revision:snapshot.revision,ids:Array(7).fill(people[0].source)}});
    assert.equal(closed,1);
    assert.equal(devices,0);
    assert.ok(!member.shows('item-v0'));
    await el.onclick({isTrusted:true});
    assert.equal(opened,'2');
    context.closed=true;
    member.dispose();
    assert.equal(closed,1,'leave must not request an ordinary close and restore the stale window');
});
