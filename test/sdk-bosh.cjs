// Minimal offline XMPP counterpart. Real Strophe client and Jitsi room.
const {setTimeout:delay} = require('node:timers/promises');
module.exports = async function reply(body,signal,scenario = {}) {
    const xml = body.toString();
    const jid = scenario.guest ? 'share@meet.invalid/87654321' : 'sample@meet.invalid/12345678';
    const features = text=>'<stream:features xmlns:stream="http://etherx.jabber.org/streams">'+text+'</stream:features>';
    let result = '';
    if (!xml.includes(' sid=')) {
        result = features('<mechanisms xmlns="urn:ietf:params:xml:ns:xmpp-sasl"><mechanism>ANONYMOUS</mechanism></mechanisms>');
    } else if (xml.includes('<auth ')) {
        result = scenario.authRejected ? '<failure xmlns="urn:ietf:params:xml:ns:xmpp-sasl"><not-authorized/></failure>'
            : '<success xmlns="urn:ietf:params:xml:ns:xmpp-sasl"/>';
    } else if (xml.includes('xmpp:restart')) {
        result = features('<bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"/>');
    } else if (xml.includes('<iq ')) {
        for (const iq of xml.match(/<iq .*?<\/iq>/g)||[]) {
            const id = iq.match(/ id="([^"]+)"/)?.[1];
            const to = iq.match(/ to="([^"]+)"/)?.[1] || 'meet.invalid';
            let payload = '';
            if (iq.includes('<bind ')) payload = '<bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"><jid>'+jid+'</jid></bind>';
            if (iq.includes('disco#info')) payload = '<query xmlns="http://jabber.org/protocol/disco#info"><identity category="server" type="im"/><feature var="urn:xmpp:ping"/></query>';
            if(iq.includes('disco#info')&&scenario.created&&to.includes('@conference.meet.invalid')){
                payload=payload.replace('</query>','<x xmlns="jabber:x:data" type="result"><field var="muc#roominfo_created_timestamp"><value>'+scenario.created+'</value></field></x></query>');
            }
            if (iq.includes('<conference ') && scenario.block?.(iq)) {
                result += '<iq xmlns="jabber:client" type="error" from="'+to+'" id="'+id+'"><error type="auth"><not-authorized xmlns="urn:ietf:params:xml:ns:xmpp-stanzas"/></error></iq>';
                continue;
            }
            if (iq.includes('<conference ')) payload = '<conference xmlns="http://jitsi.org/protocol/focus" ready="true" focusjid="focus@auth.meet.invalid"/>';
            result += '<iq xmlns="jabber:client" type="result" from="'+to+'" id="'+id+'">'+payload+'</iq>';
        }
    } else if (xml.includes('<presence ') && xml.includes('@conference.meet.invalid/')) {
        const from = xml.match(/ to="([^"]+)"/)?.[1];
        if (xml.includes('xmlns="http://jabber.org/protocol/muc"') && !xml.includes('type="unavailable"')) scenario.presence?.();
        result = '<presence xmlns="jabber:client" from="'+from+'"><x xmlns="http://jabber.org/protocol/muc#user"><item role="'+(scenario.moderator?'moderator':'participant')+'" affiliation="member" jid="'+jid+'"/><status code="110"/></x></presence>';
    }
    if (scenario.route) result += scenario.route(xml,jid,Number(!!scenario.guest));
    if (!result) await delay(250);
    return '<body xmlns="http://jabber.org/protocol/httpbind" sid="local" requests="2" hold="1" wait="60" ver="1.6">'+result+'</body>';
};
