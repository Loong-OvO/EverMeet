// No generic string redaction. Only complete, bounded messages with known
// provenance, including on reload from an editable local history file.
const native = /^WASAPI (?:CHECK|PARENT|EXCLUDE_TREE|GET_RESULT|ACTIVATION|ACTIVATION_TIMEOUT|CLIENT|INITIALIZE_48000_S16_STEREO|GET_SERVICE|EVENT_HANDLE|START|HEADER|CAPTURE|WAIT|PACKET|GET_BUFFER|WRITE)(?: HRESULT=0x[A-F0-9]{8})?$/;
const forms = {
    sound:[/^excluded=\d{1,4} proxy=\d{1,4} virtual=\d{1,4}$/],
    helper:[native,/^Windows build=\d{1,6} arch=x64 exclude=tree$/,
        /^helper (?:exit=-?\d{1,10}|signal|stdout closed|stderr error|stdout error|spawn failed|invalid handshake|handshake S16LE 48000 stereo|PCM timeout)$/],
    bridge:[/^JVB (?:constraints sent|lastN=0 maxHeight=0 audio\.all=false)$/,
        /^JVB (?:idle|verify|receiving|invalid) audio=\d{1,16} video=\d{1,16} baseline=\d{1,16} repair=\d{1,16}$/],
    guest:[/^POST (?:opening|joining|published) (?:connect|timeout|reset|truncated|size|transport|http|auth|denied|request|scope|response|terminated|local|ok) status=(?:0|[1-5]\d{2}) ms=\d{1,9} hasSid=(?:yes|no) retry=[01] (?:retry|recovered|exhausted|stop)$/],
    share:[/^(?:session disposed|share failure|stop requested|capture ended|guest disconnected|guest kicked|participant left|inbound media|unverified stats|binding lost|guest P2P|network interrupted|screen ended|guest (?:auth|denied|connect|timeout|reset|truncated|size|transport|http|request|scope|response|terminated|local)|authorization failed|publish failed|share timeout)$/]
};
function detail(stage,value){
    if(typeof value!=='string'||value.length>160||/[\r\n]/.test(value))return null;
    if(Object.hasOwn(forms,stage)&&forms[stage].some(re=>re.test(value)))return value;
    return null;
}

// Also bundled in the local SDK document. Keep the static portion of a
// recognized SDK log call only. Never join parameters or inspect objects.
function literal(value){
    if(typeof value!=='string'||value.length>110)return null;
    return [
        'Meeting controls mounted','Home controls mounted','Viewer controls mounted',
        'Desktop ready','Window is unresponsive','WebContents crashed','Window closed',
        'Display source selected','Media permission denied','Shared audio stopped',
        'Disconnecting audio context','Connecting audio context',
        'MediaStreamTrack contentHint attribute not supported','Setting updated stream and track',
        'Ignoring mute event on desktop tracks.','ICE connection restored - not sending ICE failed',
        'Not sending ICE failed - no JVB connection','Canceling connection resume task',
        'Trying to resume the XMPP connection','Conference request response contained no focusJid.',
        'Conference is not live.','Unauthorized to start the conference',
        'Response did not contain a session-id','No conference duration from backend',
        'Focus has left the room - leaving conference','Conference left',
        'Resetting JVB avg RTP stats','Resuming media transfer over the JVB connection...',
        'Suspending media transfer over the JVB connection...',
        'Not adding remote JVB tracks - no session yet','Not removing remote JVB tracks - no session yet',
        'No JVB session to be stopped','Stopping stats for jvb connection',
        'session-terminate for ice restart - done','Remove local MediaStream - no JVB JingleSession started yet',
        'Add local MediaStream - no JVB Jingle session started yet',
        'Received an answer when no peer connection exists.',
        'TypeError','Error','RangeError','ReferenceError','SyntaxError','AbortError','InvalidStateError',
        'NotAllowedError','NotReadableError','NotSupportedError','OperationError','SecurityError',
        'InvalidAccessError','DOMException','OverconstrainedError','NotFoundError','[redacted]'
    ].includes(value)?value:null;
}
function safeFrame(raw){
    if(typeof raw!=='string')return null;
    const match=raw.slice(0,4096).match(/(?:^|[/\\])(call|share|watch|home|viewer|meeting|main|host|capture|display-preload|audio|pipewire|preload|ui|lib-jitsi-meet\.min)\.c?js:([1-9]\d{0,5})(?::(\d{1,7}))?/);
    if(!match)return null;
    return (match[1]==='lib-jitsi-meet.min'?'vendor':match[1])+':'+match[2]+(match[3]?':'+match[3]:'');
}
function exception(error){
    try {
        if(error instanceof Error){
            const stack=error.stack;
            const frames=typeof stack==='string' ? stack.slice(0,4096).split('\n')
                .filter(line=>/^\s+at /.test(line)).map(safeFrame).filter(Boolean).slice(0,3):[];
            return [literal(error.name)||'Error',frames.join(' > ')||null];
        }
    } catch { /* hostile getters */ }
    return ['[redacted]',null];
}
function consoleEntry(event){
    const level=event.level==='warning'?'warn':event.level;
    const frame=typeof event.sourceId==='string'&&Number.isSafeInteger(event.lineNumber)
        ? safeFrame(event.sourceId+':'+event.lineNumber):null;
    return {frame,message:literal(event.message)||'[redacted]',level};
}
module.exports={detail,literal,safeFrame,exception,consoleEntry};
