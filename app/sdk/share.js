'use strict';

// Local SDK renderer only. The guest never loads a document or an auth URL.
function mediaControls(config) {
    const ev = sdk.events.conference;
    const levels = new Map();
    let current, support, voice = 1, sound = 1;
    let minimized = false, disposed = false;
    const selfShares = new Set();
    const videoViews = new Map();
    const viewer = watchWindow(subscriptions);
    const preview = selfView($('selfView'),client,()=>current);
    const members=memberWindow(roster,subscriptions);
    const owners = ()=>bindings(conference.getParticipants().map(p=>({
        id:p.getId?.(),link:p.getProperty?.('plusShare')
    })));
    const own = id=>selfShares.has(id);
    function subscriptions() {
        if (!joined || disposed) return;
        const constraints = Object.create(null);
        for (const [source,views] of videoViews) {
            const visible = members.shows(source) || viewer.shows(source) || [...views].some(([el,on])=>on && el.isConnected && !el.closest('[hidden]') && !el.ownerDocument.hidden
                && (!minimized || el.ownerDocument !== document));
            constraints[source] = {maxHeight:visible ? 2160 : 0};
        }
        conference.setReceiverConstraints({constraints,defaultConstraints:{maxHeight:0},lastN:-1});
    }
    const observer = new IntersectionObserver(entries=>{
        for (const {target,isIntersecting} of entries) {
            const views = videoViews.get(target.dataset.source);
            if (views?.has(target)) views.set(target,isIntersecting && target.checkVisibility());
        }
        subscriptions();
    });
    function watch(source,el,track) {
        if (!source) return;
        el.dataset.source = source;
        if (!videoViews.has(source)) videoViews.set(source,new Map());
        videoViews.get(source).set(el,false);
        observer.observe(el);
        if (track) {
            viewer.add(track,el);
            track.on(sdk.events.track.TRACK_VIDEOTYPE_CHANGED,()=>{
                if (remote.get(track)!==el || disposed) return;
                viewer.remove(el);
                viewer.add(track,el);
                regroup();
            });
        }
    }
    function unwatch(el) {
        if (!el?.dataset.source) return;
        viewer.remove(el);
        observer.unobserve(el);
        const views = videoViews.get(el.dataset.source);
        views?.delete(el);
        if (!views?.size) videoViews.delete(el.dataset.source);
        subscriptions();
    }
    document.addEventListener('visibilitychange',subscriptions);
    client.hidden(value=>{ minimized = value; subscriptions(); });
    function regroup() {
        if (disposed) return;
        const links = owners();
        for (const [id,box] of tiles) {
            if (id === null) continue;
            box.hidden = own(id) || Object.hasOwn(links,id);
        }
        for (const [track,el] of remote) {
            const id = track.getParticipantId();
            const owner = Object.hasOwn(links,id) ? links[id] : id;
            const box = tiles.get(owner);
            if (box && box !== el.parentElement) box.insertBefore(el,box.lastChild);
            if (track.getType() === 'audio') el.volume = levels.get(id) ?? 1;
        }
        for (const box of tiles.values()) {
            const videos = [...remote].filter(([track,el])=>el.parentElement===box && track.getType()==='video');
            const top = videos.find(([track])=>!track.isMuted() && track.getVideoType?.()==='desktop')
                || videos.find(([track])=>!track.isMuted());
            for (const pair of videos) {
                pair[1].hidden = pair !== top;
                viewer.refresh(pair[1],box);
            }
        }
        subscriptions();
        if ($('mixer').open) mix(); else roster();
    }
    for (const event of [ev.PARTICIPANT_PROPERTY_CHANGED,ev.USER_JOINED,ev.DISPLAY_NAME_CHANGED,
        ev.P2P_STATUS,ev.DATA_CHANNEL_OPENED,ev.CONNECTION_RESTORED]) conference.on(event,()=>queueMicrotask(regroup));
    conference.on(ev.USER_LEFT,id=>{
        levels.delete(id);
        if (selfShares.delete(id) && !disposed) {
            conference.setAudioSubscriptionMode({all:true,include:[],exclude:[...selfShares].map(key=>key+'-a0')});
        }
        if (current?.guestId === id) stop('共享成员已离开。','participant left');
        queueMicrotask(regroup);
    });
    function adjust(node,value) {
        const now = node.context.currentTime;
        node.gain.cancelScheduledValues(now);
        if (value===0) node.gain.setValueAtTime(0,now);
        else node.gain.setTargetAtTime(value,now,.015);
    }
    function bus(stereo,value) {
        const context = new AudioContext({sampleRate:48000,sinkId:{type:'none'}});
        const gain = context.createGain(), destination = context.createMediaStreamDestination();
        destination.channelCount = stereo ? 2 : 1;
        gain.gain.value = value;
        gain.connect(destination);
        const stream = destination.stream;
        return {context,gain,stream,close(){
            stream.getTracks().forEach(t=>t.stop());
            if (this.original) discard(this.original);
            context.close().catch(()=>{});
        }};
    }
    function microphone(raw) {
        const graph = bus(false,voice);
        graph.context.createMediaStreamSource(new MediaStream([raw])).connect(graph.gain);
        return graph;
    }
    function gain(shared,value) {
        if (!Number.isFinite(value)||value<0||value>2||disposed) return;
        const node=shared?current?.graph?.gain:local.get('audio')?.graph?.gain;
        if (shared) sound=value;
        else voice=value;
        if (node) adjust(node,value);
    }
    function mix() {
        $('mixShare').hidden = !current?.graph;
        roster();
    }
    let speaker;
    if (ev.DOMINANT_SPEAKER_CHANGED) conference.on(ev.DOMINANT_SPEAKER_CHANGED,id=>{
        speaker=id;
        roster();
    });
    if (ev.PARTICIPANT_CONN_STATUS_CHANGED) conference.on(ev.PARTICIPANT_CONN_STATUS_CHANGED,()=>roster());
    function roster() {
        if (disposed) return;
        const links=owners(), list=[],floating=[];
        for (const [id,box] of tiles) {
            if (own(id) || Object.hasOwn(links,id)) continue;
            const self=id===null;
            const p=self ? conference : conference.getParticipantById(id);
            const child=Object.keys(links).find(k=>links[k]===id);
            const tracks=[...remote.keys()].filter(t=>t.getParticipantId()===id || (child&&t.getParticipantId()===child));
            const live=type=>tracks.some(t=>!t.isMuted() && (type==='audio'?t.getType()==='audio'&&t.getParticipantId()===id:
                t.getType()==='video' && (t.getVideoType?.()||'camera')===type));
            const channels=self?[]:[id,child].filter(Boolean).map(endpoint=>({
                identity:endpoint,shared:endpoint!==id,value:levels.get(endpoint)??1,
                set(value){
                    if (disposed || tiles.get(id)!==box || (endpoint!==id && owners()[endpoint]!==id)) return;
                    levels.set(endpoint,value);
                    for (const [track,el] of remote) {
                        if (track.getParticipantId()===endpoint && track.getType()==='audio') el.volume=value;
                    }
                }
            }));
            list.push({box,self,channels,name:box.querySelector('.name').textContent,
                host:!!p?.isModerator?.(),connection:self?undefined:p?.getConnectionStatus?.(),
                mic:self?local.has('audio'):live('audio'),camera:self?local.has('video'):live('camera'),
                sharing:self?!!current?.published:!!child||live('desktop'),
                speaking:!!speaker && speaker===(self?conference.myUserId():id)});
            const videos=tracks.filter(t=>t.getType()==='video'&&!t.isMuted());
            const chosen=videos.find(t=>t.getVideoType?.()==='desktop')||videos[0];
            const {name,mic,speaking}=list.at(-1);
            floating.push({box,name,mic,speaking,id:self?conference.myUserId():id,
                video:self?local.get('video')?.source:chosen?.getTrack?.(),sourceName:chosen?.getSourceName?.()});
        }
        members.update(floating);
        window.meetingUI.people(list);
    }
    function mixOpen(){
        const panel=$('mixer');
        if(panel.open)return panel.close();
        mix();
        panel.show();
        $('mixClose').focus();
    }
    client.view((action,id)=>{
        if (action!=='mixed' || !current || current.id!==id || current.silent) return;
        current.mixed=true;
        state();
    });
    $('stopMix').onclick=()=>{
        if (current?.mixed) dropSound(current,wording('已停止混音。','Mixed audio stopped.'));
    };
    function state() {
        const mixed=current?.mixed && !current.silent;
        $('stopMix').hidden=!mixed;
        if (mixed || $('liveStop').hasAttribute('data-mixed')) {
            $('liveStop').toggleAttribute('data-mixed',!!mixed);
            $('liveStop').textContent=mixed?wording('停止混音共享','Stop mixed sharing'):wording('停止共享','Stop sharing');
        }
        const live = !!current;
        $('liveStop').hidden = $('shareLive').hidden = !live;
        $('shareForm').hidden = live;
        $('shareButton').ariaPressed = String(live);
        $('sendSound').hidden = !current?.graph;
        if ($('mixer').open) mix(); else roster();
    }
    function openShare(){
        if (!support) return;
        if (!current) window.meetingUI.prepareShare(support);
        state();
        $('sharing').showModal();
    };
    // The display grant belongs to this attempt. An audio-only failure
    // releases the PCM producer, graph and sender without re-prompting.
    function dropSound(s,message) {
        if (current!==s || s.silent) return;
        if (!s.options.video || s.video?.readyState!=='live') return stop(message);
        client.trace('sound','AUDIO_LOST');
        s.silent = true;
        client.trace('share','DROP_ONLY');
        s.cancelAudio?.(Error());
        s.receive = undefined;
        s.port?.close();
        s.graph?.close();
        s.graph = s.audio = s.sample = undefined;
        for (const track of s.tracks.filter(t=>t.getType()==='audio')) {
            s.tracks.splice(s.tracks.indexOf(track),1);
            discard(track);
        }
        client.share('mute',s.id).catch(()=>{});
        $('soundStats').replaceChildren();
        $('shareError').textContent = message+wording(' 画面继续共享。',' Video sharing continues.');
        if (!$('sharing').open) notices.emit('device',$('shareError').textContent);
        state();
    }
    client.shareEnded((id,message,kind)=>{
        if (current?.id!==id) return;
        if (kind==='audio') dropSound(current,message);
        else if (kind==='signaling') {
            const failures={
                auth:wording('共享访客认证失败。','Sharing guest authentication failed.'),
                denied:wording('共享连接被拒绝，请检查权限。','Sharing access was denied. Check permissions.'),
                scope:wording('共享请求超出授权范围。','The sharing request was outside its authorized scope.'),
                request:wording('共享信令请求无效。','Invalid sharing request.'),
                response:wording('共享信令响应无效。','Invalid sharing response.'),
                terminated:wording('共享信令会话已结束。','The sharing session ended.'),
                size:wording('共享信令响应过大。','The sharing response was too large.'),
                timeout:wording('共享信令请求超时，请重新共享。','Sharing timed out. Start sharing again.'),
                http:wording('共享信令服务响应异常，请重新共享。','Unexpected HTTP response. Start sharing again.'),
                local:wording('无法处理共享信令请求。','Could not process the sharing request.')
            };
            stop(failures[message] || wording('共享信令传输失败，请重新共享。','Sharing connection failed. Start sharing again.'),
                'guest '+message);
        } else stop(message,'capture ended');
    });
    client.share('info').then(info=>{
        if (!info || disposed) return;
        support = info;
        window.meetingUI.loadSound(info.sound);
        $('shareButton').disabled = false;
        $('mixButton').disabled = false;
    });
    function guard(s) {
        if (current !== s || closed || !joined || interrupted) throw Error();
    }
    function stop(message='',reason) {
        const s = current;
        if (!s) return;
        current = undefined;
        preview.clear();
        client.trace('share','STOP_REASON',reason || (closed?'session disposed':message?'share failure':'stop requested'));
        if (!message) $('sharing').close();
        clearInterval(s.timer);
        clearTimeout(s.confirm);
        clearTimeout(s.timeout);
        s.reject?.(Error());
        s.port?.close();
        s.graph?.close();
        s.video?.stop();
        for (const track of s.tracks) discard(track);
        if (s.id) client.share('stop',s.id).catch(()=>{});
        if (s.guest) {
            try { conference.setLocalParticipantProperty('plusShare',''); } catch {}
            Promise.race([Promise.resolve().then(()=>s.room?.leave()),new Promise(done=>setTimeout(done,600))])
                .catch(()=>{}).then(()=>s.connection?.disconnect()).catch(()=>{});
        }
        $('shareError').textContent = message;
        if (message && !$('sharing').open && !closed) notices.emit('device',message);
        state();
        if (message && $('sharing').open) $('sharing').scrollTop = 0;
        render('video');
        refreshLogin();
    }
    function noReceive(room) {
        client.trace('bridge','REQUESTED','JVB lastN=0 maxHeight=0 audio.all=false');
        const video = {lastN:0,defaultConstraints:{maxHeight:0},constraints:{}};
        const audio = {all:false,include:[],exclude:[]};
        room.setLastN(0);
        room.setReceiverConstraints(video);
        room.setAudioSubscriptionMode(audio);
        // The SDK caches equal requests. Replay explicitly on a new bridge.
        const channel = room.rtc?._channel;
        if (channel?.isOpen()) {
            channel.sendReceiverVideoConstraintsMessage(video);
            channel.sendReceiverAudioSubscriptionMessage(audio);
            client.trace('bridge','APPLIED','JVB constraints sent');
        }
    }
    function guest(s) {
        return new Promise((resolve,reject)=>{
            s.reject = reject;
            const fail = ()=>{
                if (s!==current) return;
                client.trace('guest','DISCONNECTED');
                stop(wording('共享成员连接中断，请重新开启。','Sharing disconnected. Start sharing again.'),'guest disconnected');
            };
            const link = s.connection = new sdk.JitsiConnection(null,null,{
                hosts:{...config.hosts},serviceUrl:location.origin+'/share-bind/'+s.id,enableWebsocketResume:false
            });
            const events = sdk.events.connection;
            link.addEventListener(events.CONNECTION_FAILED,fail);
            link.addEventListener(events.CONNECTION_DISCONNECTED,fail);
            link.addEventListener(events.CONNECTION_ESTABLISHED,()=>{
                if (s!==current) return;
                try {
                    const target = s.options.audio;
                    const room = s.room = link.initJitsiConference(encodeURIComponent(config.name.toLowerCase()).toLowerCase(),{
                        p2p:{enabled:false},startLastN:0,channelLastN:0,openBridgeChannel:true,
                        audioQuality:{stereo:!!target?.stereo,enableOpusDtx:false}
                    });
                    room.on(ev.CONFERENCE_FAILED,reason=>{
                        if (current!==s) return;
                        const errors = sdk.errors.conference;
                        if ([errors.AUTHENTICATION_REQUIRED,errors.MEMBERS_ONLY_ERROR,errors.PASSWORD_REQUIRED,
                            errors.NOT_ALLOWED_ERROR,errors.CONFERENCE_ACCESS_DENIED].includes(reason) && typeof reason==='string') {
                            client.trace('guest','GUEST_AUTH');
                            return stop(wording('共享访客入会受限，可改用常规画面共享。','Guest access denied. Try standard screen sharing.'),'guest denied');
                        }
                        client.trace('guest','GUEST_REJECTED');
                        stop('共享成员未能入会，请稍后重试。');
                    });
                    room.on(ev.KICKED,()=>{
                        if (current!==s) return;
                        client.trace('guest','GUEST_KICKED');
                        stop('共享成员已被移出会议。','guest kicked');
                    });
                    for (const key of [ev.CONFERENCE_LEFT,ev.CONNECTION_INTERRUPTED]) room.on(key,fail);
                    const suppress = ()=>{
                        if (s!==current) return;
                        try { noReceive(room); } catch { fail(); }
                    };
                    for (const key of [ev.DATA_CHANNEL_OPENED,ev.CONNECTION_RESTORED]) room.on(key,suppress);
                    room.on(ev.P2P_STATUS,()=>{
                        if(s!==current)return;
                        if(!room.isP2PActive())return suppress();
                        client.trace('bridge','SHARE_P2P');
                        stop('共享连接意外切换到直连，已停止共享。','guest P2P');
                    });
                    room.on(ev.CONFERENCE_JOINED,()=>{
                        if (s!==current) return;
                        suppress();
                        client.trace('guest','OK');
                        resolve(room);
                    });
                    room.setDisplayName(config.nickname+'（共享）');
                    noReceive(room);
                    room.join();
                } catch { fail(); }
            });
            client.trace('guest','BEGIN');
            link.connect();
        });
    }
    async function bind(s) {
        client.trace('binding','BEGIN');
        const owner = conference.myUserId(), id = s.guestId = s.room.myUserId();
        if (!id || !owner || id === owner) throw Error();
        selfShares.add(id);
        // A late track from our previous guest must never play back locally.
        conference.setAudioSubscriptionMode({all:true,include:[],exclude:[...selfShares].map(key=>key+'-a0')});
        const key = crypto.randomUUID();
        const a = '1:owner:'+id+':'+key, b = '1:guest:'+owner+':'+key;
        s.bound = ()=>conference.getParticipantById(id)?.getProperty('plusShare')===b
            && s.room.getParticipantById(owner)?.getProperty('plusShare')===a;
        conference.setLocalParticipantProperty('plusShare',a);
        s.room.setLocalParticipantProperty('plusShare',b);
        for (let i=0;i<100;i++) {
            guard(s);
            if (s.bound()) {
                client.trace('binding','OK');
                regroup();
                return;
            }
            await new Promise(resolve=>setTimeout(resolve,100));
        }
        client.trace('binding','TIMEOUT');
        stop('未能确认共享身份，请重新开启。');
        throw Error();
    }
    function system(s) {
        return new Promise((resolve,reject)=>{
            s.reject = reject;
            s.cancelAudio = reject;
            const graph = s.graph = bus(s.options.audio.stereo,sound);
            graph.stream.getAudioTracks()[0].contentHint = 'music';
            let next = 0;
            s.receive = port=>{
                s.port = port;
                const failed = ()=>{ if (current===s) dropSound(s,'系统声音已停止，请检查音频设备。'); };
                port.onmessageerror = failed;
                port.onmessage = ({data})=>{
                    if (current!==s || s.silent) return;
                    const {context,gain} = graph;
                    if (!(data instanceof Int16Array) || data.length!==1920 || context.state!=='running') return failed();
                    try {
                        const samples = context.createBuffer(2,960,48000);
                        for (let channel=0;channel<2;channel++) {
                            const out = samples.getChannelData(channel);
                            for (let i=0;i<out.length;i++) out[i] = data[2*i+channel]/32768;
                        }
                        const source = context.createBufferSource();
                        source.buffer = samples;
                        source.connect(gain);
                        if (next<context.currentTime || !next) next=context.currentTime+.06;
                        if (next-context.currentTime>.3) return failed();
                        source.start(next);
                        next+=samples.duration;
                        port.postMessage('ok');
                        resolve(graph.stream);
                    } catch { failed(); }
                };
            };
            graph.context.resume().then(()=>client.share('sound',s.id)).then(ok=>{ if (!ok) reject(Error()); },reject);
        });
    }
    window.addEventListener('message',event=>{
        if (event.source!==window || event.origin!==location.origin || event.data?.type!=='plus-pcm'
            || !current?.receive || current.id!==event.data.id || !event.ports.length) return;
        current.receive(event.ports[0]);
        current.receive = undefined;
    });
    async function publish(s,stream,mediaType) {
        guard(s);
        const [track] = sdk.createLocalTracksFromMediaStreams([{stream,mediaType,
            ...(mediaType==='video'?{videoType:'desktop'}:{})}]);
        s.tracks.push(track);
        client.trace('publish',mediaType==='audio'?'ADD_AUDIO':'ADD_VIDEO');
        await s.room.addTrack(track);
        client.trace('publish',mediaType==='audio'?'AUDIO_READY':'VIDEO_READY');
        if (s!==current || (mediaType==='audio' && s.silent)) { await discard(track); return; }
        if (mediaType==='audio') s.sample = shareSender(()=>s.room,track.getTrack(),s.options.audio);
    }
    function describeStream(id,title,values) {
        const parts = [title,...values].map((text,index)=>{
            const part = document.createElement('span');
            if (index===1) part.className='tag';
            part.textContent=text;
            return part;
        });
        $(id).replaceChildren(...parts);
    }
    async function stats(s, confirmation=false) {
        if (s.reading || s!==current) return;
        s.reading = true;
        try {
            const pc = s.room.getActivePeerConnection()?.peerconnection;
            if (s.guest && !s.bound()) {
                client.trace('binding','BIND_LOST');
                return stop('共享成员的绑定已失效，请重新开启。','binding lost');
            }
            if (s.guest && s.room.isP2PActive()) {
                client.trace('bridge','SHARE_P2P');
                return stop('共享连接意外切换到直连，已停止共享。','guest P2P');
            }
            const report = pc && await pc.getStats();
            if (s!==current) return;
            if (pc!==s.room.getActivePeerConnection()?.peerconnection) {
                preview.clear();
                client.trace('rtc','STALE');
                return;
            }
            const rows = [...(report?.values() || [])];
            if (!pc && !s.waitingForBridge) {
                s.waitingForBridge = true;
                client.trace('bridge','BRIDGE_WAIT');
            }
            if (s.guest && pc && !report) throw Error();
            if (s.guest && pc) {
                const {audio,video,baseline,other,action}=s.inbound(pc,rows,confirmation);
                if (action!==s.lastAction || action!=='idle') {
                    client.trace('bridge','INBOUND','JVB '+action+' audio='+audio+' video='+video+' baseline='+baseline+' repair='+other);
                    s.lastAction=action;
                }
                if (action==='invalid'||action==='receiving') {
                    client.trace('bridge',action==='invalid'?'FAILED_STATS':'RECEIVING');
                    return stop(action==='invalid'?'无法核实转发统计，已停止共享。':'会议服务未停止向共享连接转发媒体，已停止共享。',action==='invalid'?'unverified stats':'inbound media');
                }
                if (action==='verify') {
                    clearTimeout(s.confirm);
                    s.confirm=setTimeout(()=>stats(s,true),250);
                }
            }
            const output = await s.sample?.();
            if (s!==current) return;
            for (const track of s.tracks) {
                const raw = track.getTrack();
                if (!raw || raw.readyState!=='live' || track.isMuted()) {
                    client.trace('publish','RAW_EXPIRED');
                    if (track.getType()==='audio') return dropSound(s,'声音轨已关闭。');
                    return stop('画面轨已关闭。');
                }
                const sender = pc?.getTransceivers().find(t=>t.sender.track===raw
                    && ['sendrecv','sendonly'].includes(t.currentDirection));
                const active = sender && raw.enabled && sender.sender.getParameters().encodings?.some(e=>e.active!==false);
                const sent = rows.filter(r=>r.type==='outbound-rtp' && sender && r.mid===sender.mid && r.kind===raw.kind)
                    .reduce((sum,r)=>sum+(r.bytesSent || 0),0);
                if (active && Number.isSafeInteger(sent)) {
                    const before = s[raw.kind+'Bytes'];
                    if (typeof before==='number') {
                        const live = sent>before;
                        if (s[raw.kind+'Live']!==live) {
                            client.trace('rtc',live?'SENDING':'NO_PROGRESS');
                            s[raw.kind+'Live']=live;
                        }
                    }
                    s[raw.kind+'Bytes']=sent;
                }
                if (!active && s[raw.kind+'Active']!==false) client.trace('rtc','WAIT_CHANNEL');
                s[raw.kind+'Active']=!!active;
                const info = [active?wording('发送通道已启用','Sender enabled'):wording('等待发送通道','Waiting for sender')];
                if (raw.kind==='audio') {
                    if (output?.cap) info.push(wording('上限 ','Cap ')+Math.round(output.cap/1000)+' kbps');
                    if (output?.stereo!==undefined) info.push(output.stereo?wording('协商立体声','Stereo'):wording('协商单声道','Mono'));
                    if (output?.kbps!=null) info.push(wording('发送 ','Sending ')+output.kbps+' kbps');
                    describeStream('soundStats',s.mixed?wording('输出混音','Mixed output'):wording('系统声音','System audio'),info);
                } else {
                    const row = rows.find(r=>r.type==='outbound-rtp' && r.kind==='video' && r.mid===sender?.mid && sender);
                    if (active && row?.frameWidth) info.push(row.frameWidth+' × '+row.frameHeight);
                    if (active && row?.framesPerSecond!=null) info.push(row.framesPerSecond+' fps');
                    preview.update(s,pc,active && sent>0);
                    describeStream('screenStats',support.portal?wording('画面','Video'):wording('整屏','Screen'),info);
                }
            }
        } catch {
            if (s===current && s.guest) stop('无法确认共享连接的接收状态，已停止共享。','unverified stats');
            else if (s===current) {
                preview.clear();
                $('progress').textContent='暂时无法读取发送统计';
            }
        }
        finally { s.reading = false; }
    }
    async function begin() {
        if (current || closed || !joined || interrupted || staged || attempting) return;
        const options={...window.meetingUI.shareOptions(),sound:window.meetingUI.sound()};
        if (busy.has('video') && !options.independent) {
            $('shareError').textContent = '请等待摄像头切换完成。';
            return;
        }
        const s = current = {guest:options.independent,tracks:[],inbound:receiveGuard()};
        $('shareError').textContent = $('screenStats').textContent = $('soundStats').textContent = '';
        $('progress').textContent = '等待授权';
        state();
        refreshLogin();
        try {
            const grant = await client.share('start',options);
            if (!grant) return stop('无法开始本次共享，请关闭旧请求或检查共享选项。');
            if (current!==s) return client.share('stop',grant.id);
            Object.assign(s,grant);
            if (options.video) {
                s.stream = await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});
                s.video = s.stream.getVideoTracks()[0];
                if (s!==current) return s.video.stop();
                s.video.onended = ()=>{ if (current===s) stop('画面采集已停止。','screen ended'); };
            }
            if (options.systemAudio) {
                $('progress').textContent=wording('正在验证系统声音','Checking system audio');
                try {
                    const stream = await system(s);
                    if (!s.silent) s.audio = stream;
                } catch {
                    guard(s);
                    if (!s.silent) dropSound(s,'系统声音通道初始化失败。');
                    guard(s);
                }
            }
            guard(s);
            $('progress').textContent = s.guest?'正在确认共享身份':'正在开启共享';
            s.timeout = setTimeout(()=>{
                if (s!==current) return;
                client.trace(s.room?'publish':'guest',s.room?'PUBLISH_TIMEOUT':'TIMEOUT');
                stop($('progress').textContent+'超时，请重试。','share timeout');
            },30000);
            if (s.guest) {
                $('progress').textContent='正在连接共享成员';
                await guest(s);
                guard(s);
                $('progress').textContent='正在确认共享身份';
                await bind(s);
            }
            else s.room = conference;
            $('progress').textContent='正在添加发送轨';
            if (s.stream) await publish(s,s.stream,'video');
            if (s.audio) {
                try { await publish(s,s.audio,'audio'); }
                catch { guard(s); dropSound(s,'系统声音发送失败。'); guard(s); }
            }
            guard(s);
            clearTimeout(s.timeout);
            s.published=true;
            if (s.guest) client.share('published',s.id).catch(()=>{});
            state();
            client.trace('share','SHARE_ON');
            $('progress').textContent = wording('正在采集，以下为本机发送状态','Capturing. Local send status');
            stats(s);
            s.timer = setInterval(()=>stats(s),1000);
        } catch (error) {
            if (s!==current) return;
            const code = new Map([['InvalidStateError','INVALID_STATE'],['NotSupportedError','UNSUPPORTED'],
                ['OperationError','OPERATION'],['TypeError','SIGNATURE'],['InvalidAccessError','TRACK_SCOPE']]).get(error?.name);
            client.trace('publish',code || 'FAILED');
            stop($('progress').textContent==='正在添加发送轨'
                ? '无法添加共享轨，请检查当前摄像头及会议发送限制。'
                : '未能开启共享，请检查当前选项后重试。'); }
    }
    function ready() { subscriptions(); roster(); }
    function dispose() { disposed=true; preview.dispose(); members.dispose(); observer.disconnect(); viewer.close(); stop(); }
    function summary(){
        if (!current?.published) return;
        return {key:current,guest:current.guest,sending:!!(current.audioActive||current.videoActive),
            pc:current.guest?current.room.getActivePeerConnection()?.peerconnection:undefined};
    }
    return {summary,gain,openShare,begin,mixOpen,roster,ready,regroup,watch,unwatch,own,auxiliary:id=>own(id)||Object.hasOwn(owners(),id),microphone,stop,dispose,
        get active(){return !!current;},get regular(){return current && !current.guest;}};
}
