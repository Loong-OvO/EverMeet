const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');

module.exports=async({page,wait,wc,tap,key,shot,size})=>{
    await wait(()=>page('!!window.mixReady'),'mixed tracks');
    await page(`window.trimState=()=>{
        const boxes=[...document.querySelectorAll('.member,.memberName b,.memberDevices img,#mixRows .level,#mixRows .level input,#mixRows .level button')];
        return boxes.flatMap(box=>{
            const {x,y,width,height}=box.getBoundingClientRect();
            return [x,y,width,height];
        });
    };
    window.speak=id=>{conference.eventEmitter.emit(sdk.events.conference.DOMINANT_SPEAKER_CHANGED,id);};
    window.nameBefore=tiles.get('sample').querySelector('.name').textContent;
    void 0`);
    for(const [width,height] of [[1024,720],[400,510]]){
        await size(width,height);
        await page(`tile('sample','小满测试很长的名称 Long participant name for testing 雪山湖畔');speak('sample');void 0`);
        await wait(()=>page("!!document.querySelector('.memberName b[data-speaking=true]')"),'speaker line');
        await delay(200);
        const before=await page('trimState()');
        const frame=await page(`(()=>{
            const [voice,share]=document.querySelectorAll('#mixRows .level');
            const name=document.querySelector('.memberName b[data-speaking=true]');
            const [camera,mic]=name.closest('.memberName').querySelectorAll('img');
            return [name.clientWidth,name.scrollWidth,...[camera,mic].map(img=>img.getBoundingClientRect().x),
                ...[voice,share].map(n=>n.clientHeight)];
        })()`);
        assert.ok(frame[0]<frame[1] && frame[2]<frame[3] && frame[4]===32 && frame[5]===32);
        console.log('TRIM_BOX',width,...frame);
        assert.ok(before.length>=44);
        await page('speak(conference.myUserId());void 0');
        await delay(160);
        const after=await page('trimState()');
        const stable=await page(`!!document.querySelector('.memberName b[data-speaking=true]') && document.querySelector('.memberName b[data-speaking=true]').closest('.member').querySelectorAll('.level').length===0
            && !$('memberFloat') && $('mixer').scrollWidth<=$('mixer').clientWidth
            && [...document.querySelectorAll('.memberDevices img')].every(img=>img.naturalWidth && img.title===img.alt)
            && document.querySelectorAll('#mixRows .level').length===2 && !document.querySelector('.levelTip')`);
        assert.ok(stable,'stable member devices');
        const delta=Math.max(...before.map((v,i)=>Math.abs(v-after[i])));
        console.log('TRIM_RECT',width,before.length/4,delta);
        assert.deepEqual(after,before);
        await page("speak('sample');void 0");
        await delay(160);
        assert.deepEqual(await page('trimState()'),before);
        await shot('trim-people-'+width,wc);
    }
    await page(`document.querySelectorAll('#mixRows .level').forEach((row,i)=>{
        row.querySelector('input').id='trimRange'+i;
        row.querySelectorAll('button').forEach((b,n)=>b.id='trimButton'+i+n);
    });void 0`);
    const levels=()=>page("[...$('mixRows').querySelectorAll('input')].map(e=>e.valueAsNumber)");
    const original=await levels();
    assert.deepEqual(original,[20,70]);
    for(const i of [0,1]){
        const mute='trimButton'+i+'0';
        await tap(mute);
        assert.equal((await levels())[i],0);
        await tap(mute);
        assert.deepEqual(await levels(),original);
        await tap('trimButton'+i+'1');
        assert.equal((await levels())[i],100);
        assert.equal((await levels())[1-i],original[1-i]);
        original[i]=100;
    }
    const [x,y]=await page(`(()=>{
        const slider=$('trimRange1');
        slider.scrollIntoView({block:'center'});
        const b=slider.getBoundingClientRect();
        return [Math.floor(b.x+b.width/2),Math.floor(b.y+b.height/2)];
    })()`);
    const move=(x,y)=>wc.sendInputEvent({type:'mouseMove',x,y});
    move(x,y);
    await wait(()=>page("document.querySelector('.levelTip')?.textContent==='100%'"),'hover level');
    wc.sendInputEvent({type:'mouseDown',x,y,button:'left',clickCount:1});
    wc.sendInputEvent({type:'mouseMove',x:x+17,y,modifiers:['leftButtonDown']});
    await delay(200);
    await shot('trim-slider',wc);
    await page('void 0');
    const percent=(await levels())[1];
    assert.ok(percent>50 && percent<100);
    const [tipX,tipY]=await page("(()=>{const b=document.querySelector('.levelTip').getBoundingClientRect();return [b.left+b.width/2,b.bottom]})()");
    assert.ok(Math.abs(tipX-(x+17))<=1 && y-tipY>=7 && y-tipY<=13);
    assert.ok(await page(`document.querySelector('.levelTip').textContent==='${percent}%' && document.querySelector('.levelTip').getBoundingClientRect().bottom<${y}`));
    wc.sendInputEvent({type:'mouseUp',x:x+17,y,button:'left',clickCount:1});
    move(8,100);
    await wait(()=>page("!document.querySelector('.levelTip')"),'pointer left');
    await key(wc,'Left');
    assert.equal((await levels())[1],percent-1);
    await shot('trim-keyboard',wc);
    assert.ok(await page("document.querySelector('.levelTip')?.textContent==='"+(percent-1)+"%'"));
    await key(wc,'Tab');
    await wait(()=>page("!document.querySelector('.levelTip')"),'focus left');
    console.log('TRIM_GAIN',percent,percent-1);
    await page("tile('sample',nameBefore);speak(null);void 0");
    await size(1024,720);
};
