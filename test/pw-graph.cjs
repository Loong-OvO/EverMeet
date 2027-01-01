// Run only inside sdk-pw.sh. All sources, including meeting playback, are tones.
const {spawn,execFileSync}=require('node:child_process');
const fs=require('node:fs');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const assert=require('node:assert/strict');
const home=process.env.HOME;
function isolated(){
    assert.equal(process.env.PLUS_PW_FIXTURE,'private');
    assert.equal(home,process.env.PIPEWIRE_RUNTIME_DIR);
    assert.equal(process.env.PULSE_SERVER,'unix:'+home+'/pulse/native');
    assert.ok(home.startsWith(process.cwd()+'/out/pw-'));
}
function player(hz,device,kind) {
    isolated();
    const args=['--raw','--channels=2','--rate=48000','--format=s16'];
    const pulse=kind==='pulse';
    if (pulse) args.push('-d',device);
    else {
        args.push('-p','--target='+device,'--channel-map=FL,FR');
        if (kind==='relay') args.push('--properties','{ node.link-group = fixture-'+device+' }');
        args.push('-');
    }
    const child=spawn(pulse?'pacat':'pw-cat',args,{stdio:['pipe','ignore','ignore']});
    child.stdin.on('error',()=>{});
    const block=Buffer.alloc(4800*4);
    for(let i=0;i<4800;i++){
        const n=Math.round(4000*Math.sin(i*2*Math.PI*hz/48000));
        block.writeInt16LE(n,i*4);
        block.writeInt16LE(n,i*4+2);
    }
    function write(){
        while(!child.stdin.destroyed && child.stdin.write(block)) {}
        if (!child.stdin.destroyed) child.stdin.once('drain',write);
    }
    write();
    return child;
}
async function run(){
    isolated();
    const children=[], players=[];
    const start=(cmd,args=[])=>children.push(spawn(cmd,args,{stdio:'ignore'}));
    const sink=name=>execFileSync('pactl',['load-module','module-null-sink','sink_name='+name,'sink_properties=device.description='+name]);
    let first;
    const change=mode=>{
        if (mode==='replace') {
            execFileSync('pactl',['unload-module',String(first).trim()]);
            first=sink('DemoA');
            return;
        }
        for(const child of players.splice(0)) child.kill();
        if (mode==='native') players.push(player(500,'DemoA','native'));
        if (mode==='pulse') players.push(player(500,'DemoA','pulse'));
        if (mode==='relay') players.push(player(500,'DemoA','relay'),player(900,'DemoB','relay'));
    };
    let loop;
    try {
        start('pipewire');
        await delay(350);
        assert.ok(fs.statSync(home+'/pipewire-0').isSocket());
        start('wireplumber',['-p','policy']);
        start('pipewire-pulse');
        await delay(650);
        first=sink('DemoA');sink('DemoB');
        execFileSync('pactl',['set-default-sink','DemoB']);
        execFileSync('pw-cli',['create-node','adapter','{ factory.name=support.null-audio-sink node.name=MicMarker media.class=Audio/Source/Virtual audio.position=[ FL FR ] object.linger=true }']);
        const file=home+'/command';
        loop=setInterval(()=>{
            if (!fs.existsSync(file)) return;
            change(fs.readFileSync(file,'utf8'));
            fs.unlinkSync(file);
        },50);
        const child=spawn(require('electron'),['--headless','--ozone-platform=headless','--disable-gpu','--alsa-output-device=null',
            '--use-fake-device-for-media-stream','--user-data-dir='+home+'/profile','.','--offline-sdk','--step=pw'],
            {stdio:'inherit',timeout:120000});
        const [code]=await once(child,'exit');
        assert.equal(code,0);
    } finally {
        clearInterval(loop);
        change('');
        for (const child of children.reverse()) child.kill();
    }
}
if (require.main===module) run().catch(()=>{process.exitCode=1;});
module.exports={player,isolated};
