const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {pathToFileURL}=require('node:url');
const {consent}=require('../app/capture/consent.cjs');
const {verified,playback}=require('../app/capture/pipewire.cjs');
const {detail}=require('../app/diagnostics/messages.cjs');

test('only a live, single-use main document can approve its offered output',async t=>{
    t.mock.timers.enable({apis:['setTimeout']});
    for(const action of ['timeout','close','revoke','expired','other-window','subframe','reload','nonce','unknown','continue','approve']){
        const abort=new AbortController();
        let win,page,frame,id,valid=true;
        class BrowserWindow extends EventEmitter {
            constructor({webPreferences}){
                super();
                assert.ok(webPreferences.sandbox && webPreferences.webSecurity && webPreferences.contextIsolation && !webPreferences.nodeIntegration);
                win=this;
                frame={send:(_,data)=>{id=data.id;}};
                this.webContents=page=Object.assign(new EventEmitter(),{
                    ipc:new EventEmitter(),mainFrame:frame,getURL:()=>frame.url,
                    setAudioMuted(){},setWindowOpenHandler(){},
                    session:{setPermissionRequestHandler(){},setPermissionCheckHandler(){},setDevicePermissionHandler(){}}
                });
            }
            async loadFile(file){frame.url=pathToFileURL(file).href;}
            isDestroyed(){return !!this.closed;}
            destroy(){this.closed=true;this.emit('closed');}
            show(){this.visible=true;}
            isVisible(){return this.visible;}
            isMinimized(){return false;}
            removeMenu(){}
        }
        const result=consent({parent:{isDestroyed:()=>false},signal:abort.signal,current:()=>valid,
            outputs:[{label:'Fixture',serial:25}],video:true,en:false},{BrowserWindow});
        await Promise.resolve();
        assert.ok(id && win.isVisible());
        if(action==='timeout') t.mock.timers.tick(30000);
        if(action==='close') win.destroy();
        if(action==='revoke') abort.abort();
        if(action==='expired') valid=false;
        if(action==='reload') page.mainFrame={...frame};
        const event={sender:action==='other-window'?{}:page,senderFrame:action==='subframe'?{}:frame};
        page.ipc.emit('pw-choice',event,action==='nonce'?'old':id,action==='unknown'?26:action==='continue'?true:25);
        page.ipc.emit('pw-choice',{sender:page,senderFrame:frame},id,25);
        assert.equal(await result,action==='approve'?25:false,action);
        assert.ok(win.isDestroyed());
    }
});

test('only active output routes are offered, never idle, unrelated, own-only, or microphone nodes',()=>{
    const graph=new Map();
    function add(id,type,p,state='running'){
        const item={id,type:'PipeWire:Interface:'+type,info:{state,props:{'object.serial':id+100,...p}}};
        graph.set(id,item);
        return item.info.props;
    }
    add(1,'Client',{'client.api':'pipewire-pulse','application.process.id':99});
    add(2,'Node',{'client.id':1,'media.class':'Stream/Output/Audio'});
    const sink=add(3,'Node',{'media.class':'Audio/Sink','node.description':'Device\nA'});
    const scan=()=>playback(graph,()=>false);
    assert.equal(scan().proxy,0);
    add(4,'Client',{'pipewire.sec.pid':88});
    const recorder=add(5,'Node',{'client.id':4,'media.class':'Stream/Input/Audio','target.object':103,
        'node.name':'tap','node.dont-fallback':true,'node.dont-move':true,'node.dont-reconnect':true,
        'stream.dont-remix':true,'stream.capture.sink':true});
    for(const [i,ch] of ['FL','FR'].entries()){
        add(30+i,'Port',{'node.id':3,'port.monitor':true,'port.direction':'out','audio.channel':ch});
        add(50+i,'Port',{'node.id':5,'audio.channel':ch});
        add(60+i,'Link',{'link.output.node':3,'link.output.port':30+i,'link.input.node':5,'link.input.port':50+i},'active');
        add(70+i,'Link',{'link.output.node':2,'link.input.node':3},'active');
    }
    const [source]=scan().outputs;
    assert.equal(source.label,'Device A');
    const tap={source,pid:88,name:'tap'};
    assert.ok(verified(graph,tap));
    assert.equal(verified(graph,{...tap,source:{...source,mix:false}}),false);
    recorder['stream.capture.sink']=false;
    assert.throws(()=>verified(graph,tap));
    assert.deepEqual(playback(graph,pid=>pid===99),{outputs:[],excluded:1,proxy:0,virtual:0});
    graph.get(2).info.state='idle';
    assert.equal(scan().proxy,0);
    graph.get(2).info.state='running';
    sink['device.id']=81;
    add(81,'Device',{});
    const route={direction:'Output',device:1,index:2};
    graph.get(81).info.params={Route:[route]};
    const previous=scan().outputs[0].route;
    route.index++;
    assert.notEqual(scan().outputs[0].route,previous);
    sink['media.class']='Audio/Source/Virtual';
    assert.equal(verified(graph,tap),false);
    assert.equal(scan().outputs.length,0);
    assert.equal(detail('sound','excluded=2 proxy=1 virtual=0'),'excluded=2 proxy=1 virtual=0');
    assert.equal(detail('sound','excluded=2 proxy=1 virtual=0 Device A'),null);
});
