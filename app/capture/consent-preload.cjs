const {ipcRenderer}=require('electron');
ipcRenderer.once('pw-offer',(_event,{id,outputs,en,video})=>{
    const t=(zh,english)=>en?english:zh;
    document.documentElement.lang=en?'en':'zh-CN';
    const confirm=document.getElementById('confirm');
    const cancel=document.getElementById('cancel');
    const title=document.querySelector('h2');
    const detail=document.querySelector('p');
    let choice;
    if (outputs) {
        document.body.classList.add('mix');
        title.textContent=t('确认共享输出混音','Confirm mixed output');
        detail.textContent=t('无法分离应用。将发送所选设备上的所有声音，包括其他人的说话和通知。即使戴耳机也可能产生回声。仅本次有效。',
            'Apps cannot be isolated. Everything on the selected output will be shared, including other participants and notifications. Echo is possible even with headphones. This time only.');
        for (const {label,serial} of outputs) {
            const row=document.createElement('label');
            const radio=document.createElement('input');
            radio.type='radio';
            radio.name='output';
            const name=document.createElement('bdi');
            name.textContent=label;
            row.append(radio,name,'#'+serial);
            document.querySelector('section').append(row);
            radio.onchange=e=>{
                if (e.isTrusted && radio.checked) { choice=serial; confirm.disabled=false; }
            };
        }
        confirm.textContent=t('共享所选输出','Share selected output');
    } else {
        title.textContent=t('检测到兼容或虚拟播放流','Compatibility or virtual playback detected');
        detail.textContent=t('当前播放可能只有会议声音。继续将尝试排除会议回放，只共享可核验的应用，部分声音可能缺失。混音需另行确认。',
            'Only the meeting may be playing. Continue to try sharing verified apps without meeting audio. Some audio may be missing. Mixing requires separate approval.');
        confirm.textContent=t('仍然继续','Continue anyway');
        confirm.disabled=false;
        choice=true;
    }
    document.title=title.textContent;
    cancel.textContent=video?t('仅共享画面','Video only'):t('取消','Cancel');
    cancel.onclick=()=>window.close();
    cancel.focus();
    window.addEventListener('keydown',e=>{if (e.key==='Escape') window.close();});
    confirm.onclick=e=>{
        if (e.isTrusted && navigator.userActivation.isActive && choice) {
            confirm.disabled=true;
            ipcRenderer.send('pw-choice',id,choice);
        }
    };
});
