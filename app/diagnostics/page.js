(() => {
    const get = id => document.getElementById(id);
    function showBuild(label) {
        if (!label) return;
        for (const id of ['diagBuild','aboutBuild','buildLabel']) {
            if (get(id)) get(id).textContent=label;
        }
        get('buildLabel').hidden = !label.startsWith('DEV-');
    }
    window.meeting.onBuild(showBuild);
    const panel = get('diagnostics');
    const toggle = get('diagToggle');
    const rows = get('diagRows');
    const status = get('diagStatus');
    const clear = get('diagClear');
    const download = get('diagExport');
    const refresh = get('diagRefresh');
    const clock = new Intl.DateTimeFormat('zh-CN',{
        month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false
    });

    function item(row) {
        const entry = document.createElement('li');
        const time = document.createElement('time');
        time.textContent = clock.format(row.time);
        time.dateTime = new Date(row.time).toISOString();
        const phase = document.createElement('span');
        phase.textContent = row.stage;
        phase.title = row.component+' '+row.level;
        const result = document.createElement('div');
        result.textContent = [row.status,row.version,row.session?'会话 '+row.session:'',row.endReason].filter(Boolean).join(' ');
        entry.append(time,phase,result);
        if (row.tip || row.session || row.stack) {
            const code = document.createElement('code');
            code.textContent = [row.code,row.level,row.component,row.role,row.stack].filter(Boolean).join('  ');

            const hint = document.createElement('small');
            hint.textContent = row.tip || '';
            result.append(code,hint);
        }
        return entry;
    }

    let revision = 0;
    async function update(command) {
        const focus = document.activeElement;
        const request = ++revision;
        toggle.disabled = download.disabled = refresh.disabled = clear.disabled = true;
        rows.replaceChildren();
        status.textContent = '';
        clear.textContent = '清空';
        const state = await window.meeting.diagnostics(command).catch(()=>null);
        if (revision !== request || !panel.open) return;
        if (!state) {
            status.textContent = '无法打开诊断';
            return;
        }
        showBuild(state.label);
        toggle.checked = state.enabled;
        toggle.disabled = clear.disabled = false;
        refresh.disabled = !state.enabled;
        download.disabled = !state.rows.length;
        rows.replaceChildren(...state.rows.map(item));
        rows.scrollTop = 0;
        if (document.activeElement === document.body && panel.contains(focus)) {
            (focus.disabled ? toggle : focus).focus({preventScroll:true});
        }
        if (state.fault) status.textContent = '无法读写本机记录，请检查存储权限';
        else if (state.saved === false) status.textContent = '导出失败，请检查下载目录';
        else if (state.saved) status.textContent = '已保存到下载目录 ' + state.saved;
        else if (command === 'clear') status.textContent = '记录已清空';
        else if (state.enabled && !state.rows.length) status.textContent = '暂无记录';
    }

    get('debug').onclick = () => {
        panel.showModal();
        update('view');
    };
    window.meeting.onDiagnostics(get('debug').onclick);
    get('diagClose').onclick = () => panel.close();
    panel.onclose = () => {
        revision++;
        window.meeting.diagnosticsClosed();
        rows.replaceChildren();
        status.textContent = '';
    };
    refresh.onclick = () => update('view');
    download.onclick = () => update('export');
    toggle.onchange = () => update(toggle.checked ? 'enable' : 'disable');
    clear.onclick = () => {
        if (clear.textContent === '确认清空') update('clear');
        else clear.textContent = '确认清空';
    };
    clear.onblur = () => { clear.textContent = '清空'; };
})();
