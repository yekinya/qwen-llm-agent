import {createHmac,randomBytes} from 'node:crypto'
import {mask} from '../openclaude/src/local/privacy.mjs'
import {localizeDates} from './dates.mjs'
import {addressToken} from './address-token.mjs'

const alphabet='abcdefghijklmnopqrstuvwxyz234567'

// Five bytes give exactly eight unpadded RFC 4648 digits.
function base32(bytes){
  let n=bytes.readUIntBE(0,5),out=''
  for(let i=0;i<8;i++){
    out=alphabet[n%32]+out
    n=Math.floor(n/32)
  }
  return out
}

export class Pseudonyms {
  #key=randomBytes(32)
  #originals=new Map()

  #alias(address){
    const domain=address.slice(address.lastIndexOf('@'))
    // Never assign a colliding token to a different recipient.
    for(let i=0;;i++){
      const mac=createHmac('sha256',this.#key).update(address)
      if(i)mac.update('\0'+i)
      const alias='u'+base32(mac.digest())+domain
      const previous=this.#originals.get(alias)
      if(previous===address)return alias
      if(!previous){
        this.#originals.set(alias,address)
        return alias
      }
    }
  }
  protect(data){
    if(!this.#key)throw Error('종료된 세션')
    const hide=value=>mask(value,{email:address=>this.#alias(address)})
    // MCP duplicates structuredContent as JSON in content[].text. Scan
    // individual values there too, keeping JSON valid and both copies alike.
    return JSON.parse(JSON.stringify(data,function(key,value){
      if(typeof value!=='string')return value
      if(key==='data'&&this.type==='image'&&/^image\/(png|jpeg)$/.test(this.mimeType)&&/^[a-zA-Z0-9+/]+=*$/.test(value))return value
      if(key==='text' && /^\s*[\[{]/.test(value)){
        let parsed
        try{parsed=JSON.parse(value)}catch{}
        if(parsed)return JSON.stringify(parsed,(_,v)=>typeof v==='string'?hide(v):v)
      }
      return hide(value)
    }))
  }
  restore(data){
    if(!this.#key)throw Error('종료된 세션')
    return JSON.parse(JSON.stringify(data,(_,v)=>typeof v!=='string'?v:v.replace(addressToken,alias=>{
      const address=this.#originals.get(alias)
      if(!address)throw Error('이 세션에서 발급하지 않은 주소')
      return address
    })))
  }
  // Display is permissive. Tool inputs above must still reject unknown aliases.
  reveal(text){
    return text.replace(addressToken,alias=>this.#originals.get(alias)??alias)
  }
  close(){
    this.#originals.clear()
    this.#key?.fill(0)
    this.#key=null
  }
}

export async function modelCall(table,send,{op,args}){
  if(op==='spoke_call'){
    const result=await send({op,args:{...args,input:table.restore(args.input)}})
    return localizeDates(result._meta?.['qwen/sensitive']?table.protect(result):result)
  }
  if(op==='hub_search'||op==='hub_activity'){
    return localizeDates(table.protect(await send({op,args:table.restore(args)})))
  }
  throw Error('지원하지 않는 요청')
}

// The CLI's two stdio servers inherit one random channel from session-host.
// Keep their common table in the daemon. Standalone MCP connections own theirs.
export function modelView(send,channel){
  if(channel)return {
    call:packet=>send({op:'model_call',args:{channel,pid:process.ppid,packet}}),
    close(){}
  }
  const table=new Pseudonyms()
  return {call:packet=>modelCall(table,send,packet),close:()=>table.close()}
}
