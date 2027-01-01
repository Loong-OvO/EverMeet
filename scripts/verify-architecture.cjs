const fs=require('node:fs');
const assert=require('node:assert/strict');
module.exports=function verifyArchitecture(file,os,arm){
    const fd=fs.openSync(file,'r');
    try {
        const header=Buffer.alloc(4096);
        assert.equal(fs.readSync(fd,header),header.length);
        if (os==='Linux') {
            assert.equal(header.toString('hex',0,6),'7f454c460201');
            assert.equal(header.readUInt16LE(18),arm?183:62);
        } else if (os==='Windows') {
            assert.equal(header.toString('ascii',0,2),'MZ');
            const offset=header.readUInt32LE(60);
            assert.equal(header.readUInt32LE(offset),0x4550);
            assert.equal(header.readUInt16LE(offset+4),arm?0xaa64:0x8664);
        } else {
            assert.equal(os,'macOS');
            assert.equal(header.readUInt32LE(0),0xfeedfacf);
            assert.equal(header.readUInt32LE(4),arm?0x100000c:0x1000007);
        }
    } finally { fs.closeSync(fd); }
};
