// MPQ v0 copy-on-write replacement of existing entries. No source archive writes.
const fs = require('node:fs');
const zlib = require('node:zlib');
const path = require('node:path');

function replaceFiles(source, destination, replacements, {dropAttributes = false} = {}) {
    if (path.resolve(source) === path.resolve(destination)) throw new Error('Source must remain untouched.');
    if (fs.existsSync(destination)) throw new Error('Destination exists; refusing overwrite.');
    const original = readArchive(source);
    if (original.archiveOffset + original.header.readUInt32LE(8) !== fs.statSync(source).size)
        throw new Error('Unexpected archive trailer; refusing to rebuild.');
    if (findEntry(original,'(signature)',false)) throw new Error('Signed MPQ not supported.');
    const attributes = findEntry(original,'(attributes)',false);
    if (attributes && !dropAttributes) throw new Error('MPQ attributes require a separate update; refusing.');
    if (attributes && replacements.some(r => r.name.toLowerCase() === '(attributes)'))
        throw new Error('Cannot drop and replace MPQ attributes together.');
    const entries = replacements.map(r=>({...r,entry:findEntry(original,r.name)}));
    const hashes = Buffer.from(original.hashes);
    if (attributes) {
        // Optional checksums belong to the old contents. Tombstone the hash entry, preserving its probe chain.
        hashes.writeUInt32LE(0xfffffffe, attributes.hashOffset+12);
    }
    if (new Set(entries.map(e=>e.entry.index)).size !== entries.length) throw new Error('Duplicate replacement blocks.');
    fs.copyFileSync(source,destination,fs.constants.COPYFILE_EXCL);
    const fd = fs.openSync(destination,'r+');
    const blocks = Buffer.from(original.blocks);
    const updated = [];
    try {
        let offset = fs.fstatSync(fd).size;
        for (const r of entries) {
            // Match the source map's sector-compressed layout; avoid SINGLE_UNIT.
            const data = packSectors(r.data,original.sectorSize);
            const relative = offset-original.archiveOffset;
            if (relative + data.length > 0xffffffff) throw new Error('MPQ v0 size overflow.');
            write(fd,data,offset);
            const p = r.entry.index*16;
            blocks.writeUInt32LE(relative,p);
            blocks.writeUInt32LE(data.length,p+4);
            blocks.writeUInt32LE(r.data.length,p+8);
            blocks.writeUInt32LE(0x80000200,p+12);
            updated.push({name:r.name,index:r.entry.index,offset:relative,packed:data.length,size:r.data.length});
            offset += data.length;
        }
        const tableOffset = offset-original.archiveOffset;
        write(fd,crypt(blocks,hash('(block table)',3),true),offset);
        offset += blocks.length;
        const header = Buffer.from(original.header);
        header.writeUInt32LE(tableOffset,20);
        header.writeUInt32LE(offset-original.archiveOffset,8);
        if (attributes) write(fd,crypt(hashes,hash('(hash table)',3),true),original.archiveOffset+header.readUInt32LE(16));
        write(fd,header,original.archiveOffset);
        fs.fsyncSync(fd);
    } finally {fs.closeSync(fd);}
    const result = readArchive(destination);
    if (!result.hashes.equals(hashes)) throw new Error('Hash table changed unexpectedly.');
    if (attributes && findEntry(result,'(attributes)',false)) throw new Error('MPQ attributes still visible.');
    const replaced = new Set(updated.map(e=>e.index));
    for (let i=0;i<blocks.length/16;i++) {
        if (!replaced.has(i) && !result.blocks.subarray(i*16,i*16+16).equals(original.blocks.subarray(i*16,i*16+16)))
            throw new Error('Unrelated MPQ block changed: '+i);
    }
    for (const r of entries) {
        if (!readFile(destination,r.name).equals(r.data)) throw new Error('Patched entry round-trip failed: '+r.name);
    }
    return {archiveOffset:original.archiveOffset,replacements:updated,unchangedBlockEntries:blocks.length/16-updated.length};
}

function packSectors(data,sectorSize) {
    const count=Math.ceil(data.length/sectorSize);
    const offsets=Buffer.alloc((count+1)*4),parts=[];
    let offset=offsets.length;
    for(let i=0;i<count;i++) {
        const raw=data.subarray(i*sectorSize,Math.min(data.length,(i+1)*sectorSize));
        const compressed=Buffer.concat([Buffer.from([2]),zlib.deflateSync(raw,{level:9})]);
        const sector=compressed.length<raw.length?compressed:raw;
        offsets.writeUInt32LE(offset,i*4);
        parts.push(sector);offset+=sector.length;
    }
    offsets.writeUInt32LE(offset,count*4);
    return Buffer.concat([offsets,...parts]);
}

function readFile(file,name) {
    const archive=readArchive(file),e=findEntry(archive,name);
    const fd=fs.openSync(file,'r');
    try {
        let data=read(fd,archive.archiveOffset+e.offset,e.packed);
        let key=hash(name.split(/[\\/]/).at(-1),3);
        if (e.flags & 0x20000) key=((key+e.offset)^e.size)>>>0;
        if (e.flags & 0x1000000) {
            if (e.flags & 0x10000) data=crypt(data,key,false);
            return expand(data,e.size,e.flags);
        }
        if (!(e.flags & 0x300)) return data.subarray(0,e.size);
        const count=Math.ceil(e.size/archive.sectorSize);
        let table=data.subarray(0,(count+1)*4);
        if (e.flags & 0x10000) table=crypt(table,(key-1)>>>0,false);
        const parts=[];
        for(let i=0;i<count;i++) {
            let sector=data.subarray(table.readUInt32LE(i*4),table.readUInt32LE((i+1)*4));
            if(e.flags & 0x10000) sector=crypt(sector,(key+i)>>>0,false);
            parts.push(expand(sector,Math.min(archive.sectorSize,e.size-i*archive.sectorSize),e.flags));
        }
        return Buffer.concat(parts);
    } finally {fs.closeSync(fd);}
}

function readArchive(file) {
    const fd=fs.openSync(file,'r');
    try {
        const prefix=read(fd,0,Math.min(fs.fstatSync(fd).size,1024*1024));
        let archiveOffset=-1;
        for(let p=0;p+32<=prefix.length;p+=512) if(prefix.readUInt32LE(p)===0x1a51504d){archiveOffset=p;break;}
        if(archiveOffset<0) throw new Error('No MPQ header.');
        const header=read(fd,archiveOffset,32);
        if(header.readUInt16LE(12)!==0) throw new Error('Only MPQ v0 is supported.');
        const hashes=crypt(read(fd,archiveOffset+header.readUInt32LE(16),header.readUInt32LE(24)*16),hash('(hash table)',3),false);
        const blocks=crypt(read(fd,archiveOffset+header.readUInt32LE(20),header.readUInt32LE(28)*16),hash('(block table)',3),false);
        return {archiveOffset,header,hashes,blocks,sectorSize:512<<header.readUInt16LE(14)};
    } finally {fs.closeSync(fd);}
}

function findEntry(a,name,required=true) {
    const first=hash(name,1),second=hash(name,2),found=[];
    for(let p=0;p<a.hashes.length;p+=16) {
        if(a.hashes.readUInt32LE(p)!==first || a.hashes.readUInt32LE(p+4)!==second) continue;
        const index=a.hashes.readUInt32LE(p+12);
        if(index>=a.blocks.length/16) continue;
        const q=index*16,flags=a.blocks.readUInt32LE(q+12);
        if(!(flags & 0x80000000)) continue;
        found.push({index,hashOffset:p,offset:a.blocks.readUInt32LE(q),packed:a.blocks.readUInt32LE(q+4),size:a.blocks.readUInt32LE(q+8),flags});
    }
    if(found.length>1) throw new Error('Ambiguous locale entries: '+name);
    if(!found.length && required) throw new Error('Missing archive entry: '+name);
    return found[0];
}
function expand(data,size,flags) {
    if(data.length===size) return data;
    if((flags & 0x200) && data[0]===2) {
        const result=zlib.inflateSync(data.subarray(1));
        if(result.length!==size) throw new Error('Inflated size mismatch.');
        return result;
    }
    throw new Error('Unsupported MPQ compression.');
}
function read(fd,offset,size) {
    const result=Buffer.alloc(size);
    if(fs.readSync(fd,result,0,size,offset)!==size) throw new Error('Short read.');
    return result;
}
function write(fd,data,offset) {
    if(fs.writeSync(fd,data,0,data.length,offset)!==data.length) throw new Error('Short write.');
}
function hash(text,type) {
    let a=0x7fed7fed,b=0xeeeeeeee;
    for(const c of Buffer.from(text.toUpperCase())) {
        a=(table[(type<<8)+c]^((a+b)>>>0))>>>0;
        b=(c+a+b+((b<<5)>>>0)+3)>>>0;
    }
    return a;
}
function crypt(input,key,encrypt) {
    const result=Buffer.from(input);let seed=0xeeeeeeee;
    for(let p=0;p+4<=input.length;p+=4) {
        seed=(seed+table[0x400+(key&255)])>>>0;
        const raw=input.readUInt32LE(p),decoded=(raw^((key+seed)>>>0))>>>0;
        result.writeUInt32LE(decoded,p);
        key=(((((~key)<<21)>>>0)+0x11111111)|(key>>>11))>>>0;
        const plain=encrypt?raw:decoded;
        seed=(plain+seed+((seed<<5)>>>0)+3)>>>0;
    }
    return result;
}
const table=new Uint32Array(1280);
let seed=0x100001;
for(let i=0;i<256;i++) for(let j=0;j<5;j++) {
    seed=(seed*125+3)%0x2aaaab;const high=(seed&0xffff)<<16;
    seed=(seed*125+3)%0x2aaaab;table[i+j*256]=(high|(seed&0xffff))>>>0;
}
module.exports={replaceFiles,readFile,readArchive};
