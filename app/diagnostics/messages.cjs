// No generic string redaction. Only complete, bounded messages with known
// provenance, including on reload from an editable local history file.
const native = /^WASAPI (?:CHECK|PARENT|EXCLUDE_TREE|GET_RESULT|ACTIVATION|ACTIVATION_TIMEOUT|CLIENT|INITIALIZE_48000_S16_STEREO|GET_SERVICE|EVENT_HANDLE|START|HEADER|CAPTURE|WAIT|PACKET|GET_BUFFER|WRITE)(?: HRESULT=0x[A-F0-9]{8})?$/;
const forms = {
    helper:[native,/^Windows build=\d{1,6} arch=x64 exclude=tree$/,
        /^helper (?:exit=-?\d{1,10}|signal|stdout closed|stderr error|stdout error|spawn failed|invalid handshake|handshake S16LE 48000 stereo|PCM timeout)$/],
    bridge:[/^JVB (?:constraints sent|lastN=0 maxHeight=0 audio.all=false)$/,
        /^JVB (?:idle|verify|receiving|invalid) audio=\d{1,16} video=\d{1,16} baseline=\d{1,16} repair=\d{1,16}$/],
    share:[/^(?:session disposed|share failure|stop requested|capture ended|guest disconnected|guest kicked|participant left|inbound media|unverified stats|binding lost|guest P2P|network interrupted|screen ended|guest denied|authorization failed|publish failed|share timeout)$/]
};
function detail(stage,value){
    if(typeof value!=='string'||value.length>160||/[\r\n]/.test(value))return null;
    if(Object.hasOwn(forms,stage)&&forms[stage].some(re=>re.test(value)))return value;
    return null;
}
module.exports={detail};
