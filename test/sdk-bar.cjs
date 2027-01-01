const assert=require('node:assert/strict');

// Both PCs transport real SDK local tracks over isolated Chromium loopbacks.
// Compare what the user reads to transport rows, never to UI store values.
module.exports=async function({tap,wc,page,wait,shot,key,size}){
    await tap('network');
    await wait(()=>page("!!$('switchNetwork') && /kbps|Mbps/.test($('networkStats').innerText) && transportSamples.main.length>=3"),'both transports');
    for(const side of ['main','guest']){
        if(side==='guest')await tap('switchNetwork');
        const {values,history,ordinary}=await page(`({
            values:Object.fromEntries([...$('networkStats').querySelectorAll('.statLine')].map(el=>[el.firstChild.textContent,el.lastChild.textContent])),
            history:window.transportSamples,ordinary:window.ordinarySample
        })`);
        const matches=(label,value,b=1024)=>{
            const [text,unit]=values[label].split(' ');
            const power=(b===1024?['B','KiB','MiB']:['bps','kbps','Mbps']).indexOf(unit);
            return power>=0 && Math.abs(value/b**power-Number(text))<=.00501;
        };
        assert.ok(ordinary[1]>0 && ordinary[2]>0);
        const main=history.main.map(([time,up,down])=>[time,up+ordinary[1],down+ordinary[2]]);
        const [own,peers]=side==='main'?[main,history.guest]:[history.guest,main];
        const sample=own.find(([time,up,down])=>matches('累计上传',up)&&matches('累计下载',down)
            &&own.some(([t,s,r])=>time>t&&matches('上传速率',Math.round(8000*(up-s)/(time-t)),1000)
                &&matches('下载速率',Math.round(8000*(down-r)/(time-t)),1000)));
        assert.ok(sample,'transport bytes and rate '+side);
        const peer=peers.find(([,up,down])=>matches('本场合计上传',sample[1]+up)&&matches('本场合计下载',sample[2]+down));
        assert.ok(peer,'combined bytes '+side);
        console.log('SDK_TRANSPORT_OK',side,JSON.stringify({sent:sample[1],received:sample[2],ordinarySent:ordinary[1],ordinaryReceived:ordinary[2],
            totalSent:sample[1]+peer[1],totalReceived:sample[2]+peer[2],up:values['上传速率'],down:values['下载速率']}));
        await shot('sdk-network-'+side,wc);
    }
    await tap('duration');
    await wait(()=>page("/本次独立共享/.test($('barPopup').textContent)&&!$('barPopup').innerText.endsWith('00:00:00')"),'share duration');
    assert.ok(await page("$('clock').textContent.startsWith('00:15:')"),'MUC conference timestamp');
    await shot('sdk-duration',wc);
    await tap('overview');
    await shot('sdk-details',wc);
    await tap('barClose');
    assert.ok(await page("!$('barPopup') && document.activeElement===$('overview')"));
    await size(400,490);
    await tap('network');
    await tap('switchNetwork');
    await shot('sdk-narrow',wc);
    assert.ok(await page("$('barPopup').getBoundingClientRect().bottom<=document.querySelector('nav').getBoundingClientRect().top"),'network clear of controls');
    await key(wc,'Escape');
    await size(1024,720);
};
