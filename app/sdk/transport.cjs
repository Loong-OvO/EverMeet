const https = require('node:https');
const { randomUUID } = require('node:crypto');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');

// Only these transport failures can opt into guest retries. Never classify
// an arbitrary exception by its message, or forward a native error string.
class TransportFailure extends Error {
    constructor(kind,status=0,unsent=false) {
        super(status && status!==200 ? ([401,403].includes(status)?'BOSH_DENIED':'BOSH_HTTP')
            : 'Meeting transport unavailable');
        this.kind = kind;
        this.status = status;
        this.unsent = unsent;
    }
}

function request(url,signal,body) {
    return new Promise((resolve,reject) => {
        let status=0;
        const fail = error => {
            const code=error?.code;
            // A reset or timeout does not establish whether the POST arrived.
            const unsent = !status && (code==='EAI_AGAIN' && error.syscall==='getaddrinfo'
                || ['ECONNREFUSED','ENETUNREACH','EHOSTUNREACH','ETIMEDOUT'].includes(code) && error.syscall==='connect');
            const kind = code==='ETIMEDOUT' ? 'timeout' : unsent ? 'connect'
                : ['ECONNRESET','EPIPE'].includes(code) ? 'reset' : 'transport';
            reject(new TransportFailure(kind,status,unsent));
        };
        const req = https.request(url,{
            signal,method:body ? 'POST' : 'GET',
            headers:body ? {'Content-Type':'text/xml; charset=utf-8','Content-Length':body.length} : {}
        },response => {
            status=response.statusCode;
            if (status !== 200) {
                response.destroy();
                return reject(new TransportFailure('http',status));
            }
            const chunks = [];
            let length = 0;
            response.on('data',chunk => {
                length += chunk.length;
                if (length > 2*1024*1024) {
                    reject(new TransportFailure('size',status));
                    response.destroy();
                }
                else chunks.push(chunk);
            });
            response.once('error',fail);
            response.once('close',() => { if (!response.complete) reject(new TransportFailure('truncated',status)); });
            response.once('end',() => { if (response.complete) resolve(Buffer.concat(chunks).toString()); });
        });
        req.once('error',fail);
        req.setTimeout(body ? 90000 : 12000,()=>{
            reject(new TransportFailure('timeout',status));
            req.destroy();
        });
        req.end(body);
    });
}

// The pinned SDK puts its token argument both in the BOSH URL and in the
// allocation IQ. Give it a session-local reference. Only resolve that reference
// on this side of the private protocol, immediately before the HTTPS POST.
function envelope(xml,code) {
    const invalid = () => { throw Error(code); };
    if (/<!DOCTYPE/i.test(xml)) invalid();
    const root = new DOMParser({errorHandler:invalid}).parseFromString(xml,'application/xml').documentElement;
    if (root.nodeName !== 'body' || root.namespaceURI !== 'http://jabber.org/protocol/httpbind') invalid();
    return root;
}

// The SDK joins a second MUC for the same meeting's lobby. Only a correlated
// main-room disco result can identify it; never extend a sharing guest's scope.
const disco = 'http://jabber.org/protocol/disco#info';
function roomInfo(root,grant,reply) {
    if (grant.guest) return;
    for (const iq of Array.from(root.childNodes)) {
        if (iq.nodeName!=='iq' || iq.namespaceURI!=='jabber:client'
            || iq.getAttribute('type')!==(reply?'result':'get')
            || iq.getAttribute(reply?'from':'to')!==grant.room) continue;
        const id=iq.getAttribute('id');
        const query=iq.getElementsByTagNameNS(disco,'query')[0];
        if (!id || id.length>128 || query?.parentNode!==iq) continue;
        if (!reply) {
            grant.discovery=id;
            continue;
        }
        if (id!==grant.discovery) continue;
        grant.discovery=undefined;
        grant.lobby=undefined;
        if (!Array.from(query.childNodes).some(child=>child.nodeName==='feature'
            && child.namespaceURI===disco && child.getAttribute('var')==='muc_membersonly')) continue;
        const expected=grant.room.split('@')[0]+'@lobby.'+grant.domain;
        for (const field of Array.from(query.getElementsByTagNameNS('jabber:x:data','field'))) {
            const form=field.parentNode;
            if (form.parentNode===query && form.nodeName==='x' && form.namespaceURI==='jabber:x:data'
                && form.getAttribute('type')==='result'
                && field.getAttribute('var')==='muc#roominfo_lobbyroom'
                && field.getElementsByTagNameNS('jabber:x:data','value')[0]?.textContent===expected) {
                grant.lobby=expected;
            }
        }
    }
}

function bindFocus(body,grant,retiring) {
    const invalid = () => { throw Error('FOCUS_SCOPE'); };
    const xml = body.toString();
    const root = envelope(xml,'BOSH_REQUEST');
    if (retiring) {
        const leaving = Array.from(root.childNodes).filter(n=>n.nodeType===1);
        if (!grant.guest || !grant.sid || (!leaving.length && root.getAttribute('type')!=='terminate')
            || leaving.some(n=>n.nodeName!=='presence' || n.getAttribute('type')!=='unavailable'
                || n.getElementsByTagNameNS('*','conference').length)) invalid();
    }
    if (!grant.sid) {
        if (grant.opening || root.hasAttribute('sid') || root.getAttribute('to') !== grant.domain
            || root.firstChild || xml.includes(grant.ref)) throw Error('BOSH_REQUEST');
        grant.opening = true;
        return body;
    }
    if (root.getAttribute('sid') !== grant.sid
        || (root.hasAttribute('to') && root.getAttribute('to') !== grant.domain)) throw Error('BOSH_REQUEST');
    for (const presence of Array.from(root.getElementsByTagNameNS('*','presence'))) {
        if (presence.parentNode !== root || !presence.hasAttribute('to')) continue;
        const [target,resource,extra]=presence.getAttribute('to').split('/');
        if (target!==grant.room && (!grant.lobby || target!==grant.lobby || !resource || extra!==undefined)) invalid();
    }
    let bound = false;
    for (const element of Array.from(root.getElementsByTagNameNS('*','conference'))) {
        const iq = element.parentNode;
        if (element.namespaceURI !== 'http://jitsi.org/protocol/focus'
            || iq.parentNode !== root || iq.nodeName !== 'iq' || iq.namespaceURI !== 'jabber:client'
            || iq.getAttribute('type') !== 'set' || iq.getAttribute('to') !== grant.focus
            || element.getAttribute('room') !== grant.room) invalid();
        if (grant.guest) {
            if (element.hasAttribute('token')) invalid();
            continue;
        }
        if (element.getAttribute('token') !== grant.ref) invalid();
        element.setAttribute('token',grant.token);
        bound = true;
    }
    roomInfo(root,grant,false);
    if (!bound) {
        if (xml.includes(grant.ref)) invalid();
        return body;
    }
    const result = new XMLSerializer().serializeToString(root);
    if (result.includes(grant.ref)) invalid();
    return Buffer.from(result);
}

function transport(target,name,signal,send=request) {
    const endpoint = new URL('/http-bind',target.origin);
    endpoint.searchParams.set('room',name.toLowerCase());
    let grant;
    const session = new AbortController();
    signal = AbortSignal.any([signal,session.signal]);
    signal.addEventListener('abort',()=>{
        endpoint.searchParams.delete('token');
        grant = undefined;
    },{once:true});
    return {
        retire() { session.abort(); },
        get hasSid() { return Boolean(grant?.sid); },
        restrictGuest(domains) {
            if (signal.aborted || grant) throw Error('AUTH');
            grant = {guest:true,ref:randomUUID(),domain:domains.anonymousdomain || domains.domain,
                focus:domains.focus || 'focus.'+domains.domain,
                room:encodeURIComponent(name.toLowerCase()).toLowerCase()+'@'+domains.muc.toLowerCase()};
        },
        authorize(token,domains) {
            if (signal.aborted || grant) throw Error('AUTH');
            grant = {token,ref:randomUUID(),domain:domains.domain,focus:domains.focus || 'focus.'+domains.domain,
                room:encodeURIComponent(name.toLowerCase()).toLowerCase()+'@'+domains.muc.toLowerCase()};
            endpoint.searchParams.set('token',token);
            return grant.ref;
        },
        async post(body,query='',retiring=false) {
            if (signal.aborted || !body.length || body.length > 2*1024*1024
                || query !== (grant?.token ? '?token='+grant.ref : '')) throw Error('BOSH_REQUEST');
            const payload = grant ? bindFocus(body,grant,retiring) : body;
            let xml;
            try { xml = await send(endpoint,signal,payload); }
            catch (error) {
                if (grant?.guest && !grant.sid && error instanceof TransportFailure && error.unsent) {
                    grant.opening=false;
                }
                throw error;
            }
            if (signal.aborted || !/^\s*(?:<\?xml[^>]*>\s*)?<body[\s>]/i.test(xml)) throw Error('BOSH_RESPONSE');
            let response = xml;
            if (grant) {
                // Later responses normally omit sid. Never switch sessions.
                const root = envelope(xml,'BOSH_RESPONSE');
                const sid = root.getAttribute('sid');
                if (grant.guest && !retiring) {
                    if (Array.from(root.childNodes).some(child=>child.localName==='failure'
                        && child.namespaceURI==='urn:ietf:params:xml:ns:xmpp-sasl')) throw Error('BOSH_AUTH');
                    if (root.getAttribute('type')==='terminate') throw Error('BOSH_TERMINATED');
                }
                if (!grant.sid) {
                    if (!sid && root.getAttribute('type') !== 'terminate') throw Error('BOSH_RESPONSE');
                    grant.sid = sid;
                } else if (root.hasAttribute('sid') && sid !== grant.sid) throw Error('BOSH_RESPONSE');
                roomInfo(root,grant,true);
                // Rejected IQs can echo token attributes, including XML character references.
                if (xml.includes('&#')) response = new XMLSerializer().serializeToString(root);
                if (!grant.guest) response = response.replaceAll(grant.token,grant.ref);
            }
            return new Response(response,
                {headers:{'Content-Type':'text/xml','Cache-Control':'no-store'}});
        }
    };
}
module.exports = {request,transport,TransportFailure,envelope};
