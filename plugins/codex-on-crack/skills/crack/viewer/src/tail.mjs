import fs from 'node:fs/promises';
import {realpathSync} from 'node:fs';
import path from 'node:path';
import {Adapter} from './adapter.mjs';
const MAX_RECORD_BYTES = 15 * 1024 * 1024;
export class Tail {
 constructor(file,index,details,normalized=false,authorize=null){this.normalized=normalized;this.file=path.resolve(file);this.authorize=authorize;if(!authorize){try{this.file=path.join(realpathSync.native(path.dirname(this.file)),path.basename(this.file));}catch{}}this.index=index;this.details=details;this.reset();this.status='Waiting'}
 reset(){this.adapter=new Adapter({source:`source-${this.index}`,details:this.details,normalized:this.normalized});this.offset=0;this.pending=Buffer.alloc(0);this.line=0;this.ino=null;this.discard=false}
 async poll(){
  let handle;
  try{
   const parent=path.dirname(this.file);
   try {
    if(realpathSync.native(parent)!==parent)throw Error('Source path changed');
   } catch (error) {
    if (!this.authorize || error.code !== 'ENOENT') throw error;
    throw Object.assign(new Error('Source parent is missing'), { code: 'source_path' });
   }
   const entry=await fs.lstat(this.file,{bigint:true});
   if(!entry.isFile()||entry.isSymbolicLink())throw Error('Not a regular source file');
   handle=await fs.open(this.file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
   const st=await handle.stat({bigint:true});
   if(!st.isFile()||st.dev!==entry.dev||st.ino!==entry.ino||realpathSync.native(parent)!==parent)throw Error('Source path changed');
   await this.authorize?.(handle,st,entry,this.offset);
   const size=Number(st.size);
   if(!Number.isSafeInteger(size))throw Error('Invalid source size');
   if(this.ino!==null&&(st.ino!==this.ino||size<this.offset))this.reset();this.ino=st.ino;
   let budget=8*1024*1024;
   while(this.offset<size&&budget>0){const length=Math.min(256*1024,size-this.offset,budget);const b=Buffer.alloc(length);const {bytesRead}=await handle.read(b,0,length,this.offset);if(!bytesRead)break;this.offset+=bytesRead;budget-=bytesRead;
    const chunk=Buffer.concat([this.pending,b.subarray(0,bytesRead)]);let start=0,end;
    while ((end = chunk.indexOf(10, start)) !== -1) {
      this.line++;
      if (!this.discard && end > start) {
        if (end - start > MAX_RECORD_BYTES) {
          this.adapter.errors++;
        } else {
          const line = chunk.toString('utf8', start, end);
          try { this.adapter.ingest(JSON.parse(line), this.line); }
          catch { this.adapter.errors++; }
        }
      }
      this.discard = false;
      start = end + 1;
    }
    this.pending = this.discard ? Buffer.alloc(0) : chunk.subarray(start);
    if (this.pending.length > MAX_RECORD_BYTES) {
      this.pending = Buffer.alloc(0);
      this.discard = true;
      this.adapter.errors++;
    }
   }
   this.status=this.offset<size?'Loading':'Watching';this.checkedAt=new Date().toISOString();this.error=null;
  }catch(error){this.status='Unavailable';this.error=error.code??'source_changed'}finally{await handle?.close()}
 }
}
