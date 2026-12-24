import {createCipheriv,createDecipheriv,createHmac,hkdfSync,randomBytes,timingSafeEqual} from 'node:crypto'
import table from './codes.json' with {type:'json'}

export const codes=new Map(Object.entries(table).map(([id,row])=>[Number(id),row]))
export const C=Object.freeze(Object.fromEntries([...codes].map(([id,row])=>[row.name,id])))
export const REQUEST=0, RESPONSE=1, PUSH=2, ERROR=3
export const randomHex=()=>randomBytes(32).toString('hex')
export function bytes(hex){
  if(typeof hex!=='string'||!/^[0-9a-f]{64}$/i.test(hex))throw Error('invalid key')
  return Buffer.from(hex,'hex')
}
export const equal=(a,b)=>timingSafeEqual(bytes(a),bytes(b))
export function proof(token,cn,sn,label='qw-srv'){
  return createHmac('sha256',token).update(label).update(bytes(cn)).update(bytes(sn)).digest('hex')
}
export function keys(token,cn,sn){
  const salt=Buffer.concat([bytes(cn),bytes(sn)])
  const key=label=>Buffer.from(hkdfSync('sha256',token,salt,label,32))
  return {c2s:key('c2s'),s2c:key('s2c')}
}
export function hello(kind){
  return {proto:1,client:{kind,pid:process.pid,label:'qwen'},cn:randomHex()}
}
export function authProof(admin,{client,cn},sn){
  return proof(admin,cn,sn,'qw-'+client.kind+'-'+client.pid)
}

function nonce(counter){
  const buf=Buffer.alloc(12)
  buf.writeBigUInt64BE(counter,4)
  return buf
}
function invalid(code,header,reply=false){
  throw Object.assign(Error(code),{code,op:header.readUInt32BE(4),rid:header.readUInt32BE(8),reply})
}
export function parseHeader(h,server,encrypted){
  if(h.readUInt16BE(0)!==0x5157)invalid('magic',h)
  const f=h[3],kind=f&3,op=h.readUInt32BE(4),rid=h.readUInt32BE(8),length=h.readUInt32BE(12)
  if(server?kind!==REQUEST:kind===REQUEST)invalid('direction',h)
  if(h[2]!==1)invalid('version',h,true)
  if(f&0xe4 || Boolean(f&8)!==encrypted || (kind===PUSH)!==(rid===0))invalid('flags',h)
  if(!encrypted&&op!==C.hello&&kind!==ERROR&&length>16384)invalid('length',h,true)
  const row=codes.get(op)
  if(row&&!row.kinds.includes(kind))invalid('direction',h)
  if(length>(row?.max??16384))invalid('length',h,true)
  if(length<(encrypted?17:1))invalid('length',h)
  return {op,rid,length,kind,last:Boolean(f&16)}
}

// A single synchronous reader per direction. Advance the receive counter only
// after authentication. The hello handler installs the keys before the next byte.
export class Wire {
  constructor(server=false){
    this.server=server
    this.header=Buffer.alloc(16)
    this.offset=0
    this.sent=this.received=0n
  }
  secure({c2s,s2c}){
    if(this.tx)throw Error('already secured')
    this.tx=this.server?s2c:c2s
    this.rx=this.server?c2s:s2c
  }
  encode(op,rid,body,kind=this.server?RESPONSE:REQUEST,last=true){
    const data=Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body))
    const h=Buffer.alloc(16)
    h.writeUInt16BE(0x5157)
    h[2]=1
    h[3]=kind|(last?16:0)|(this.tx?8:0)
    h.writeUInt32BE(op,4)
    h.writeUInt32BE(rid,8)
    h.writeUInt32BE(data.length+(this.tx?16:0),12)
    parseHeader(h,!this.server,!!this.tx)
    if(!this.tx)return Buffer.concat([h,data])
    const cipher=createCipheriv('chacha20-poly1305',this.tx,nonce(this.sent++),{authTagLength:16})
    cipher.setAAD(h,{plaintextLength:data.length})
    return Buffer.concat([h,cipher.update(data),cipher.final(),cipher.getAuthTag()])
  }
  feed(chunk,emit){
    let i=0
    while(i<chunk.length){
      const buf=this.payload??this.header
      const n=chunk.copy(buf,this.offset,i,i+buf.length-this.offset)
      this.offset+=n
      i+=n
      if(!this.payload && this.offset>=2 && buf.readUInt16BE(0)!==0x5157)invalid('magic',buf)
      if(this.offset<buf.length)continue
      this.offset=0
      if(!this.payload){
        this.meta=parseHeader(buf,this.server,!!this.rx)
        this.payload=Buffer.allocUnsafe(this.meta.length)
        continue
      }
      this.payload=null
      let data=buf
      if(this.rx){
        const cipher=createDecipheriv('chacha20-poly1305',this.rx,nonce(this.received),{authTagLength:16})
        cipher.setAAD(this.header,{plaintextLength:buf.length-16})
        cipher.setAuthTag(buf.subarray(-16))
        data=Buffer.concat([cipher.update(buf.subarray(0,-16)),cipher.final()])
        this.received++
      }
      const {op,rid,kind,last}=this.meta
      if(!last||this.parts){
        const p=this.parts??={op,rid,kind,size:0,buffers:[]}
        if(p.op!==op||p.rid!==rid||p.kind!==kind)invalid('fragment',this.header)
        p.size+=data.length
        if(p.size>(codes.get(op)?.max??16384)||p.buffers.length>=4096)invalid('length',this.header,true)
        p.buffers.push(data)
        if(!last)continue
        data=Buffer.concat(p.buffers)
        this.parts=null
      }
      const body=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(data))
      if(!body||typeof body!=='object'||Array.isArray(body))throw Error('object required')
      emit({op,rid,kind,body})
    }
  }
}
