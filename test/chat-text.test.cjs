const test=require('node:test');
const assert=require('node:assert/strict');
const {parts,marks,copyable}=require('../frontend/chat-text.ts');

test('inline styles round trip without parsing remote markup, URLs or multiline spans',()=>{
    for(const text of ['**粗体** *italic* `a < b`','<img src=x> [text](javascript:test)','**one\ntwo**','a\nb','***']){
        const spans=parts(text);
        assert.ok(spans.every(p=>['strong','em','code','span'].includes(p.tag)));
        assert.equal(spans.map(p=>p.tag==='span'?p.text:marks[p.tag]+p.text+marks[p.tag]).join(''),text);
    }
    assert.deepEqual(parts('**a** *b* `c`').map(p=>p.tag),['strong','span','em','span','code']);
});
test('clipboard policy blocks links including credentials in paths and hidden delimiters',()=>{
    assert.ok(copyable('  **原文**\n  '));
    for(const text of ['https://sample.invalid/private','http：//sample.invalid/#key','token=sample','j\u200bwt:demo']){
        assert.equal(copyable(text),false);
    }
});
