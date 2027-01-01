// Run only in virtual-bars.sh's private compositor, X server and clipboard.
const assert=require('node:assert/strict');
const path=require('node:path');
const {clipboard}=require('electron');
const {setTimeout:delay}=require('node:timers/promises');
const exec=require('node:util').promisify(require('node:child_process').execFile);

module.exports=async function(options){
    const {win,host,js,page,click,shot,wait,view}=options;
    const {HOME,DISPLAY,WAYLAND_DISPLAY,XDG_RUNTIME_DIR,PLUS_VIRTUAL_X11}=process.env;
    assert.ok(PLUS_VIRTUAL_X11==='yes' && DISPLAY===':173' && WAYLAND_DISPLAY==='wayland-0'
        && HOME.startsWith(path.resolve(__dirname,'../out/desktop-')) && XDG_RUNTIME_DIR===HOME+'/run');
    const input=async(...args)=>{
        await exec(path.join(HOME,'pointer'),args.map(String),{timeout:4000});
        await delay(130);
    };
    let wc=host;
    // Measure glyphs only. The desktop pointer and keyboard create every selection.
    async function point(selector,fraction=.5){
        const [left,top]=await wc.executeJavaScript(`(()=>{
            const target=document.querySelector(${JSON.stringify(selector)});
            const rect=document.createRange();
            rect.selectNodeContents(target);
            const r=rect.getBoundingClientRect();
            return [r.x+r.width*${fraction},r.y+r.height/2];
        })()`);
        const {x,y}=win.getContentBounds();
        assert.ok(left>0 && top>0);
        return [Math.round(x+left*wc.getZoomFactor()),Math.round(y+top*wc.getZoomFactor())];
    }
    const drag=async(from,to=from)=>{
        const [x,y]=await point(from,0), [end,bottom]=await point(to,1);
        await input(x+1,y,'down',x+10,y,end-1,bottom,'up');
    };
    const double=async selector=>input(...await point(selector),'down','up','down','up');
    const ctrlA=()=>input('ctrl',30);
    const selected=()=>wc.executeJavaScript("window.getSelection().toString()");
    async function verify(expected,label){
        const normalize=value=>value.replace(/\s+/g,'');
        assert.ok(normalize(await selected())===normalize(expected),label+' selection');
        clipboard.clear();
        await input('ctrl',46);
        assert.ok(normalize(await clipboard.readText())===normalize(expected),label+' clipboard');
    }
    async function selection(meeting,tap){
        wc=meeting;
        await double('.chatTop h2');
        await verify('','title');
        await drag('.chatBy b');
        await verify('','author');
        await drag('.chatBy b','.chatText code');
        await verify('','drag from header');
        await double('.chatText strong');
        await verify('Bright','bold');
        await double('.chatText code');
        await verify('Pixel','code');
        await drag('.chatText span','.chatText code');
        await verify('Hello Bright Pixel','formatted');
        await shot('selected-message',wc);
        await tap('chatEdit');
        await drag('.chatText span','article:nth-of-type(2) .chatText span');
        await verify('Hello Bright Pixel Second','cross header');
        await drag('.chatMessageEvent bdi');
        await verify(await page("document.querySelector('.chatMessageEvent bdi').textContent"),'system');
        await ctrlA();
        await verify(await page("[...document.querySelectorAll('.chatText,.chatMessageEvent')].map(el=>el.textContent).join('')"),'public select all');
        await tap('chatEdit');
        await wc.insertText('Edit me');
        await ctrlA();
        await verify('Edit me','composer');
        await wc.insertText('改写');
        assert.ok(await page("$('chatEdit').textContent==='改写'"));
        await page("$('chatPeer').selectedIndex=1;$('chatPeer').dispatchEvent(new Event('change',{bubbles:true}));void 0");
        await wait(()=>page("document.querySelector('.chatText')?.innerText==='Private'"),'private tab');
        await double('.chatText span');
        await verify('Private','private');
        await ctrlA();
        await verify('Private','private select all');
        await tap('chatEdit');
        await verify('','clear previous selection');
        await tap('mixButton');
        await wait(()=>page("!!document.querySelector('.memberName b')"),'member rows');
        assert.equal(await page("getComputedStyle(document.querySelector('.memberName b')).userSelect"),'none');
        await double('.memberName b');
        await verify('','member portal');
        await tap('exit');
        await wait(()=>!view(),'selection exit');
        console.log('SELECTION_CHAT_OK public private markdown code system cross-header editor');
    }
    try{
        await double('#join h1');
        await verify('','home double');
        await drag('#join h1');
        await verify('','home drag');
        await ctrlA();
        await verify('','home all');
        await click('name');
        await ctrlA();
        await host.insertText('Sample');
        await ctrlA();
        assert.ok(await js("$('name').selectionStart===0 && $('name').selectionEnd===6"));
        await verify('Sample','input');
        await host.insertText('Demo');
        assert.ok(await js("$('name').value==='Demo'"));
        console.log('SELECTION_HOME_OK double drag select-all copy replace');
        await click('homeSettings');
        await drag('#devicesTitle');
        await verify('','settings title');
        await click('category');
        await host.insertText('audio');
        await ctrlA();
        await verify('audio','settings search');
        await click('settingsDone');
        await click('debug');
        await double('#diagTitle');
        await verify('','diagnostics title');
        assert.ok(await js("getComputedStyle($('diagRows')).userSelect==='none'"));
        assert.ok(await js("getComputedStyle(document.querySelector('#diagnostics input[type=search]')).userSelect==='text'"));
        await click('diagClose');
        await require('./sdk-chat.cjs')({...options,selection});
    }finally{
        clipboard.clear();
        clipboard.selection.clear();
    }
};
