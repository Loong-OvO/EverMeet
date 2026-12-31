// Offline rehearsal only. These are inert byte strings, not an updater or
// substitutes for verifying Developer ID, notarization or OS rollback.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {generateKeyPairSync,sign,verify} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

test('offline update rehearsal rejects damaged or foreign artifacts and only restores a verified backup', t => {
    const root = path.join(__dirname,'../out');
    fs.mkdirSync(root,{recursive:true});
    const dir = fs.mkdtempSync(path.join(root,'update-fixture-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const {publicKey,privateKey} = generateKeyPairSync('ed25519');
    const current = path.join(dir,'current');
    const backup = path.join(dir,'backup');
    const previous = Buffer.from('preview fixture 1');
    const candidate = Buffer.from('preview fixture 2');
    const signature = sign(null,candidate,privateKey);
    const rollbackSignature = sign(null,previous,privateKey);
    fs.writeFileSync(current,previous);
    function rehearse(bytes,sig,start) {
        if (!verify(null,bytes,publicKey,sig)) return 'rejected';
        fs.copyFileSync(current,backup);
        fs.writeFileSync(current,bytes);
        if (start()) return 'healthy';
        const copy = fs.readFileSync(backup);
        if (!verify(null,copy,publicKey,rollbackSignature)) return 'recovery required';
        fs.writeFileSync(current,copy);
        return 'restored';
    }
    assert.equal(rehearse(Buffer.from('damaged'),signature,assert.fail),'rejected');
    const other = generateKeyPairSync('ed25519');
    assert.equal(rehearse(candidate,sign(null,candidate,other.privateKey),assert.fail),'rejected');
    assert.deepEqual(fs.readFileSync(current),previous);
    assert.ok(!fs.existsSync(backup));
    assert.equal(rehearse(candidate,signature,()=>false),'restored');
    assert.deepEqual(fs.readFileSync(current),previous);
    assert.equal(rehearse(candidate,signature,()=>{
        fs.writeFileSync(backup,'unexpected');
        return false;
    }),'recovery required');
    assert.notDeepEqual(fs.readFileSync(current),Buffer.from('unexpected'));
});
