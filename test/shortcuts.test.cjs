const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { shortcuts, validate } = require('../app/shortcuts.cjs');

test('invalid or duplicate keys leave current registration intact, disabling and leaving unregister', () => {
    const live = new Map();
    const keys = shortcuts({
        register(key,fn) { live.set(key,fn); return true; },
        unregister:key => live.delete(key)
    },{mic:()=>{},stop:()=>{}});
    const mic = 'Control+Shift+M', stop = 'Control+Alt+X';
    assert.deepEqual(keys.apply({mic,stop}).unavailable,[]);
    assert.throws(()=>keys.apply({mic,stop:mic}));
    for (const value of [null,undefined,'D','Control+Shift+X+Q','Alt+Tab','Control+Shift+1']) {
        assert.throws(()=>validate({mic:value,stop}));
    }
    assert.deepEqual([...live.keys()],[mic,stop]);
    keys.apply({mic:'',stop});
    assert.deepEqual([...live.keys()],[stop]);
    keys.release();
    assert.equal(live.size,0);
});

test('conflicts fall back to trusted windows only, ignore composition, modifiers and repeat', () => {
    let stop = 0, mic = 0;
    const keys = shortcuts({register(key) {
        if (key.endsWith('Q')) throw Error('unsupported');
        return false;
    }}, {stop:()=>stop++,mic:()=>mic++});
    const panel = new EventEmitter(), viewer = new EventEmitter();
    const input = (wc,code,extra={}) => wc.emit('before-input-event',{ preventDefault(){} },
        {type:'keyDown',code,control:true,shift:true,alt:false,...extra});
    keys.listen(panel);
    keys.listen(viewer);
    const config = {mic:'Control+Shift+W',stop:'Control+Alt+Q'};
    assert.deepEqual(keys.apply(config).unavailable,Object.values(config));
    input(panel,'KeyW');
    input(viewer,'KeyQ',{shift:false,alt:true});
    for (const extra of [{isAutoRepeat:true},{type:'keyUp'},{isComposing:true},{alt:true},{meta:true}]) input(viewer,'KeyW',extra);
    keys.release();
    input(panel,'KeyW');
    assert.deepEqual([mic,stop],[1,1]);
});
