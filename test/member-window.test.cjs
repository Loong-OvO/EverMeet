const {test}=require('node:test');
const assert=require('node:assert/strict');
const {authorize}=require('../app/sdk/member-window.cjs');
test('only commands from the current local member window and generation pass',()=>{
    const url=require('node:url').pathToFileURL(require('node:path').resolve(__dirname,'../app/members.html')).href;
    const page={mainFrame:{url},getURL:()=>url,isDestroyed:()=>false};
    const event={sender:page,senderFrame:page.mainFrame};
    const allow=(e=event,id='current',action='audioOff')=>authorize(e,page,'current',id,action);
    assert.ok(allow());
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
