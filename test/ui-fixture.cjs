// Offline meeting page only. The app never loads this markup in a real call.
// No platform screen picker, microphone, camera, signalling or live chat.
function fixture(sharing) {
    window.pageClicks = 0;
    document.addEventListener('pointerdown',() => window.pageClicks++);
    window.partner = '';
    window.link = '';
    window.ready = sharing;
    const other = sharing ? 'local' : 'guest';
    const peer = { getId:()=>other, getDisplayName:()=> '共享测试', getProperty:()=>window.partner, getTracks:()=>[] };
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 450;
    const brush = canvas.getContext('2d');
    const screens = {};
    navigator.mediaDevices.getDisplayMedia = async () => canvas.captureStream(10);
    navigator.mediaDevices.enumerateDevices = async () => [
        { kind:'audioinput', deviceId:'input', label:'测试麦克风' },
        { kind:'videoinput', deviceId:'camera', label:'测试摄像头' },
        { kind:'audiooutput', deviceId:'output', label:'测试扬声器' }
    ];
    const outputs = window.outputs = {};
    const context = new AudioContext();
    const silent = () => context.createMediaStreamDestination().stream;
    let mic = false, camera = false;
    let publication = silent();
    const local = {
        isMuted: () => sharing ? !window.testStream : !mic,
        getTrack: () => (sharing && window.testStream || publication).getAudioTracks()[0],
        setEffect: async effect => {
            local._streamEffect = effect;
            publication = effect.startEffect(publication);
        }
    };
    const item = (id, name, link, screen) => {
        const audio = outputs[id] = document.createElement('audio');
        audio.srcObject = silent();
        const tracks = [{ getVideoType:()=>undefined, isMuted:()=>false, isAudioTrack:()=>true,
            getTrack:()=>audio.srcObject.getAudioTracks()[0], containers:[audio] }];
        if (screen) {
            screens[id] = canvas.captureStream(10).getVideoTracks()[0];
            tracks.push({ getVideoType: () => 'desktop', isMuted: () => false, isAudioTrack: () => false, getTrack: () => screens[id] });
        }
        return { getId:()=>id, getDisplayName:()=>name, getProperty:()=>link, getTracks:()=>tracks };
    };
    const nonce = '00000000-0000-4000-8000-000000000001';
    const members = [
        item('ep-alpha', '小满', '1:owner:screen-1:' + nonce),
        item('screen-1', '共享访客', '1:guest:ep-alpha:' + nonce, true),
        item('ep-beta', '小满', '', true)
    ];
    const room = {
        isJoined: () => window.ready, myUserId: () => sharing ? 'guest' : 'local',
        setLocalParticipantProperty: (_, link) => { window.link = link; },
        getLocalTracks: () => window.testStream ? [{
            getVideoType: () => 'desktop', isMuted: () => false, getTrack: () => window.testStream.getVideoTracks()[0]
        }] : [],
        getLocalAudioTrack: () => local,
        getParticipantById: id => members.find(m => m.getId() === id),
        getParticipants: () => [...members.filter(m => m.getId() !== window.departed), ...(window.present ? [peer] : [])]
    };
    setInterval(() => {
        brush.fillStyle = '#292929';
        brush.fillRect(0, 0, canvas.width, canvas.height);
        brush.font = '24px sans-serif';
        brush.fillStyle = '#fff';
        brush.fillText('离线画布', 250, 225);
    }, 100);
    // Send a canvas through a local peer pair. The conference membership is
    // synthetic, but the metrics pane reads the browser's own inbound report.
    window.startStats = async (duplex = false) => {
        const tx = new RTCPeerConnection({iceServers:[]}), rx = new RTCPeerConnection({iceServers:[]});
        tx.onicecandidate = e => e.candidate && rx.addIceCandidate(e.candidate);
        rx.onicecandidate = e => e.candidate && tx.addIceCandidate(e.candidate);
        const item = members[1].getTracks().find(t => !t.isAudioTrack());
        rx.ontrack = e => {
            item.getTrack = () => e.track;
            item.getSourceName = () => 'screen-1-v0';
            const player = document.createElement('video');
            player.muted = true;
            player.srcObject = new MediaStream([e.track]);
            window.rtcPlayer = player;
            player.play();
        };
        tx.addTrack(screens['screen-1']);
        await tx.setLocalDescription(await tx.createOffer());
        await rx.setRemoteDescription(tx.localDescription);
        if (duplex) {
            // The real bridge reads rx once per poll. Save its actual report
            // locally for an independent check against the displayed values.
            const read = rx.getStats.bind(rx);
            const samples = window.transports = [];
            rx.getStats = async () => {
                const report = await read();
                const tr = [...report.values()].find(row => row.type === 'transport');
                if (tr) {
                    const pair = report.get(tr.selectedCandidatePairId);
                    samples.push({sent:tr.bytesSent,received:tr.bytesReceived,time:tr.timestamp,
                        up:pair?.availableOutgoingBitrate,down:pair?.availableIncomingBitrate});
                }
                return report;
            };
            rx.addTrack(sharing ? window.testStream.getVideoTracks()[0] : screens['ep-beta']);
            room.isP2PActive = () => true;
            window.decoded = async () => [...(await tx.getStats()).values()].some(r => r.framesDecoded > 0);
        }
        await rx.setLocalDescription(await rx.createAnswer());
        await tx.setRemoteDescription(rx.localDescription);
        room.getActivePeerConnection = () => rx;
        window.stopStats = () => {
            tx.close();
            rx.close();
            room.getActivePeerConnection = () => null;
            window.rtcPlayer.srcObject = null;
            item.getTrack = () => screens['screen-1'];
        };
    };
    const state = { 'features/chat':{}, 'features/participants-pane':{} };
    if (!sharing) state['features/keyboard-shortcuts'] = { shortcuts:new Map([['D',{
        helpDescription:'keyboardShortcuts.toggleScreensharing',
        handler:() => {
            navigator.mediaDevices.getDisplayMedia({video:true,audio:true}).then(stream => {
                window.primaryHistory ??= [];
                window.primaryHistory.push(stream);
                window.testStream = stream;
                stream.getVideoTracks()[0].onended = () => { if (window.testStream === stream) window.testStream = null; };
            }).catch(e => { window.pickError = e.name; });
        }
    }]]) };
    if (sharing) state['features/screen-share'] = { desktopAudioTrack:local };
    const stage = document.getElementById('stage');
    const pane = document.querySelector('aside');
    function render() {
        document.getElementById('new-toolbox').hidden = !window.ready;
        stage.textContent = window.ready ? '小满' : '等候入会';
        document.getElementById('name').textContent = window.ready ? '小满  ep-alpha' : '请等待主持人放行';
        document.getElementById('self').textContent = '小禾  麦克风' + (mic ? '开' : '关') + '  视频' + (camera ? '开' : '关');
    }
    window.enter = () => { window.ready = true; render(); };
    window.APP = {
        conference: { _room:room, isLocalAudioMuted: () => !mic, isLocalVideoMuted: () => !camera,
            onAudioDeviceChanged: id => { window.selectedInput = id; },
            onVideoDeviceChanged: id => { window.selectedCamera = id; },
            toggleAudioMuted: () => { mic = !mic; render(); }, toggleVideoMuted: () => { camera = !camera; render(); },
            hangup: () => { window.ready = false; render(); } },
        store: {
            getState: () => state,
            dispatch: ({ type }) => {
                window.lastAction = type;
                const people = state['features/participants-pane'].isOpen = type === 'PARTICIPANTS_PANE_OPEN';
                const chat = state['features/chat'].isOpen = type === 'OPEN_CHAT';
                pane.hidden = !(chat || people);
                document.querySelector('#people').hidden = !people;
                document.querySelector('#chat').hidden = !chat;
            }
        }
    };
    render();
}

module.exports = sharing => `<!doctype html>
<meta charset="utf-8">
<style>
    * { box-sizing:border-box }
    [hidden] { display:none }
    body { margin:0; color:white; font:14px/1.5 "Noto Sans CJK SC",sans-serif; display:flex; height:100vh; background:#292929 }
    main { flex:1; display:grid; place-content:center; text-align:center; position:relative }
    #new-toolbox { position:absolute; bottom:14px; left:50%; transform:translateX(-50%); background:#141414; padding:12px; border-radius:6px }
    #stage { display:grid; place-items:center; width:144px; height:144px; border-radius:50%; background:#4079d3; font-size:28px; margin:auto }
    @media (max-height:400px) and (max-width:440px) {
        #stage { width:112px; height:112px }
    }
    #name { margin-top:16px }
    #self, small { position:absolute; bottom:16px; left:16px; background:#141414; border-radius:6px; padding:6px 10px }
    small { top:16px; bottom:auto; font-size:13px; color:#ccddf9 }
    #self { top:16px; bottom:auto; left:auto; right:16px }
    @media (max-width:440px) {
        small { left:44px }
        #self { right:44px }
    }
    @media (min-height:850px) {
        #self, small { top:58px }
    }
    aside { width:min(315px,50%); background:#141414; padding:16px }
    aside div { padding:16px 0; border-bottom:1px solid #3d3d3d }
    #chat { height:100%; display:flex; flex-direction:column; border:0 }
    #chat[hidden] { display:none }
    p { padding:12px; border-radius:6px; background:#292929 }
    #chat p { margin-top:auto }
</style>
<main>
    <small>离线测试</small>
    <div class="new-toolbox visible" id="new-toolbox" hidden>网页会控</div>
    <div id="stage"></div><div id="name"></div><div id="self"></div>
</main>
<aside hidden>
    <section id="people" hidden>
        <h2>成员</h2><div>小禾（我）</div><div>小满  ep-alpha</div><div>共享访客  screen-1</div><div>小满  ep-beta</div>
    </section>
    <section id="chat" hidden>
        <h2>聊天</h2><p>小满<br>这是本地测试消息。</p>
    </section>
</aside>
<script>(${fixture.toString()})(${Boolean(sharing)})</script>`;
