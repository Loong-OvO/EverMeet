const {randomUUID}=require('node:crypto');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const file=path.resolve(__dirname,'../members.html');
const url=pathToFileURL(file).href;
const commands=new Set(['ready','audioOn','audioOff','videoOn','videoOff','back','close',
    'strip','stripTools','grid','gridTools']);

function authorize(event,page,generation,id,command) {
    return generation===id && typeof id==='string' && commands.has(command)
        && event.sender===page && !page.isDestroyed() && event.senderFrame===page.mainFrame
        && event.senderFrame?.url===url && page.getURL()===url;
}

function install({wc,panel,signal,allowed,origin}) {
    const {BrowserWindow,MessageChannelMain}=require('electron');
    let current,last=-Infinity;
    function close(discard=false){
        if(current&&!current.win.isDestroyed()){
            if(discard===true)current.discard=true;
            current.win.destroy();
        }
    }
    signal.addEventListener('abort',close,{once:true});
    wc.once('destroyed',close);
    wc.on('render-process-gone',close);
    wc.ipc.handle('member-window',async(event,id,open)=>{
        if(event.sender!==wc||event.senderFrame!==wc.mainFrame||!allowed()||
            typeof id!=='string'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id))return false;
        if(open===false&&current?.id===id){close();return true;}
        const compact=open==='compact';
        if(compact&&current?.id===id)return current.compact();
        if((open!==true&&!compact)||current||performance.now()-last<350)return false;
        last=performance.now();
        const generation=randomUUID(),frame=event.senderFrame;
        const win=new BrowserWindow({
            width:416,height:42,minWidth:332,minHeight:42,frame:false,show:false,
            alwaysOnTop:true,skipTaskbar:false,maximizable:false,fullscreenable:false,
            backgroundColor:'#141414',webPreferences:{
                partition:'members-'+generation,sandbox:true,contextIsolation:true,devTools:false,
                nodeIntegration:false,webSecurity:true,preload:path.resolve(__dirname,'../ui-dist/floating.js')
            }
        });
        let ready=false,requested=compact,collapsed=false,returning=false,restoreFull=false;
        const token=current={win,id,compact(){
            if(!owns()||win.isDestroyed())return false;
            if(win.isMinimized())win.restore();
            requested=true;
            switchWindow();
            return true;
        }};
        function switchWindow(){
            if(!ready||!requested||!owns()||panel.isDestroyed()||!win.isVisible()||win.isMinimized())return;
            requested=false;
            collapsed=true;
            // KWin ignores minimize while the owning window is fullscreen.
            // Let the WM finish that transition before folding the meeting.
            if(panel.isFullScreen()){
                restoreFull=true;
                panel.once('leave-full-screen',fold);
                panel.setFullScreen(false);
            } else fold();
        }
        function fold(){
            if(!owns()||win.isDestroyed()||panel.isDestroyed())return;
            panel.minimize();
            win.focus();
        }
        const page=win.webContents;
        const owns=()=>current?.win===win&&!wc.isDestroyed()&&frame===wc.mainFrame&&!signal.aborted&&allowed();
        const notify=action=>{
            if(!wc.isDestroyed()&&frame===wc.mainFrame&&!signal.aborted)wc.send('sdk-view','members',{id,action});
        };
        const terminate=()=>{if(current?.win===win)close();};
        win.removeMenu();
        win.setAlwaysOnTop(true);
        page.setAudioMuted(true);
        page.session.setPermissionCheckHandler(()=>false);
        page.session.setPermissionRequestHandler((_w,_p,done)=>done(false));
        page.session.on('will-download',e=>e.preventDefault());
        page.setWindowOpenHandler(()=>({action:'deny'}));
        page.on('will-navigate',e=>e.preventDefault());
        page.on('console-message',e=>e.preventDefault());
        page.on('render-process-gone',terminate);
        page.on('unresponsive',terminate);
        page.on('did-start-navigation',e=>{if(e.isMainFrame&&e.url!==url)terminate();});
        const startup=setTimeout(()=>{
            if(!ready){if(owns())notify('failed');terminate();}
        },8000);
        win.once('closed',()=>{
            clearTimeout(startup);
            panel.off('leave-full-screen',fold);
            if(current?.win!==win)return;
            current=undefined;
            notify('closed');
            if((collapsed||returning)&&!token.discard&&!signal.aborted&&!wc.isDestroyed()
                &&frame===wc.mainFrame&&!panel.isDestroyed()){
                const full=()=>{
                    if(!current&&!signal.aborted&&!wc.isDestroyed()&&frame===wc.mainFrame&&!panel.isDestroyed())
                        panel.setFullScreen(true);
                };
                const minimized=panel.isMinimized();
                if(restoreFull&&minimized)panel.once('restore',full);
                if(minimized)panel.restore();
                panel.show();
                panel.focus();wc.focus();
                if(restoreFull&&!minimized)full();
            }
        });
        let tools=false,grid=false,videoHeight=220,stamp=0,count=0,control=-Infinity;
        function fit(hasVideo,expanded){
            const [w,h]=win.getContentSize();
            if(grid)videoHeight=Math.max(110,h-42-(tools?40:0));
            tools=expanded;grid=hasVideo;
            const bar=42+(tools?40:0);
            win.setMaximumSize(4096,4096);
            win.setMinimumSize(332,bar+(grid?110:0));
            win.setMaximumSize(4096,grid?4096:bar);
            win.setContentSize(w,bar+(grid?videoHeight:0));
        }
        for(const name of ['minimize','restore','show','hide'])win.on(name,()=>{
            if(owns()){
                notify(win.isVisible()&&!win.isMinimized()?'show':'hide');
                if(name==='restore'||name==='show')switchWindow();
            }
        });
        page.ipc.on('member-control',(e,token,cmd)=>{
            if(!owns()||!authorize(e,page,generation,token,cmd))return;
            const now=performance.now();
            if(now-stamp>=1000){stamp=now;count=0;}
            if(++count>32)return terminate();
            if(cmd==='close')return terminate();
            if(cmd==='back'){returning=true;return terminate();}
            if(cmd==='ready'){
                ready=true;
                clearTimeout(startup);
                return switchWindow();
            }
            if(cmd.startsWith('grid')||cmd.startsWith('strip'))return fit(cmd.startsWith('grid'),cmd.endsWith('Tools'));
            if(win.isMinimized()||!win.isVisible()||!win.isFocused()||now-control<180)return;
            control=now;
            notify(cmd);
        });
        try {
            await win.loadFile(file);
            if(!owns()||page.getURL()!==url){terminate();return false;}
            const {port1,port2}=new MessageChannelMain();
            frame.postMessage('plus-port',{origin,type:'member-stream',id},[port1]);
            page.postMessage('member-stream',generation,[port2]);
            win.show();
            return true;
        } catch {if(owns())notify('failed');terminate();return false;}
    });
    return close;
}
module.exports={install,authorize};
