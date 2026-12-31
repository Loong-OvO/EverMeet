// Local-only analysis for a prepared, synthetic two-channel loopback sample.
// The conference pilot must be audible on the meeting output, never on the share bus.
function inspectStereo(left, right, rate) {
    if (!left?.length || left.length !== right?.length || left.length < rate
        || !Number.isInteger(rate) || rate < 8000 || rate > 192000) throw Error();
    function amplitude(samples,hz,offset,count) {
        let re = 0, im = 0;
        const step = 2*Math.PI*hz/rate;
        for (let i=0;i<count;i++) {
            const v = samples[i+offset];
            if (!Number.isFinite(v)) throw Error();
            re += v * Math.cos(i*step);
            im += v * Math.sin(i*step);
        }
        return 2*Math.hypot(re,im)/count;
    }
    const count = Math.floor(rate/10);
    let reference = 0, leak = 0, crossed = 0, windows = 0;
    for (let start=0;start+count<=left.length;start+=count) {
        const expected = Math.min(amplitude(left,440,start,count),amplitude(right,880,start,count));
        const crosstalk = Math.max(amplitude(left,880,start,count),amplitude(right,440,start,count));
        const pilot = Math.max(amplitude(left,1370,start,count),amplitude(right,1370,start,count));
        if (expected > .002) { reference += expected; windows++; }
        leak = Math.max(leak,pilot);
        crossed = Math.max(crossed,crosstalk);
    }
    if (windows < 8) return { result:'missing' };
    reference /= windows;
    const db = value => Math.round(20*Math.log10(Math.max(1e-6,value/reference)));
    return { result:leak > reference*.01 ? 'feedback' : crossed > reference*.1 ? 'mono' : 'clear',
        leak:db(leak), crossed:db(crossed) };
}

if (typeof module !== 'undefined') module.exports = inspectStereo;
else {
    const file = document.getElementById('sample');
    const summary = document.getElementById('result');
    file.onchange = async () => {
        const input = file.files[0];
        if (!input) return;
        const context = new OfflineAudioContext(2,48000,48000);
        try {
            if (input.size > 12000000 || !input.name.toLowerCase().endsWith('.wav')) throw Error();
            const buffer = await context.decodeAudioData(await input.arrayBuffer());
            if (buffer.numberOfChannels !== 2 || buffer.duration > 30) throw Error();
            const report = inspectStereo(buffer.getChannelData(0),buffer.getChannelData(1),buffer.sampleRate);
            summary.textContent = {
                missing:'没有足够的左右参考音，检查声道和标定电平。',
                feedback:'检测到会议标记回送。',
                mono:'声道串扰过高。',
                clear:'本段未检测到超限回送。'
            }[report.result] + (report.leak == null ? '' : ' 回放标记 ' + report.leak + ' dB，串扰 ' + report.crossed + ' dB。')
                + ' 结果仅适用于这段录音。';
        } catch { summary.textContent = '请选择 1–30 秒内的双声道 WAV，最大 12 MB。'; }
        finally { file.value = ''; }
    };
}
