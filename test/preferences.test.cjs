const test = require('node:test');
const assert = require('node:assert/strict');
const {clean} = require('../app/preferences.cjs');
test('presentation preferences never carry identity, consent, URLs or media grants',()=>{
    const defaults=clean();
    assert.deepEqual(clean({mirror:1,quality:'custom',name:'demo',layout:'constructor',language:'https://example.invalid',share:true,keys:null}),defaults);
    assert.deepEqual(clean({...defaults,language:'en',mirror:false,keys:false,layout:'single'}),
        {...defaults,language:'en',mirror:false,keys:false,layout:'single'});
});
