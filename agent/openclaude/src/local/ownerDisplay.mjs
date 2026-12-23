import {randomUUID} from 'node:crypto'
import {request} from '../../../hub/ipc.mjs'
import {headless} from '../../../hub/view.mjs'
import {addressToken,AddressStream} from '../../../hub/address-token.mjs'

const timeout=500

// Only local owner output uses the CLI view. A panel has its own table in
// Assistant, and unattended jobs consume machine-readable results.
function ownerChannel(){
  const channel=process.env.QWEN4_CHANNEL
  if(/^[a-f0-9]{32}$/.test(channel) && !headless(process.env.QWEN4_WORKSPACE))return channel
}

async function reveal(parts,channel,send){
  if(parts.length===1)return parts[0]
  // Keep the surrounding answer out of IPC. One lookup per block, even
  // for a long recipient list. The hub leaves unknown addresses unchanged.
  const aliases=parts.filter((_,i)=>i%2)
  let timer
  try{
    const args={channel,pid:process.pid,text:aliases.join('\n')}
    // The socket timeout measures inactivity. Also bound the whole lookup
    // if only a partial response arrives.
    const reply=await Promise.race([
      send({op:'model_reveal',args},undefined,timeout),
      new Promise(resolve=>{timer=setTimeout(resolve,timeout)})
    ])
    const addresses=reply?.text?.split('\n')
    if(addresses?.length===aliases.length)
      for(const [i,address] of addresses.entries())parts[2*i+1]=address
  }catch{} // An unavailable hub must not suppress the answer.
  finally{clearTimeout(timer)}
  return parts.join('')
}

// ownerView can reuse the very same object as the transcript. Never edit it.
export function needsReveal(message){
  return message.type==='assistant' && !message.isApiErrorMessage &&
    message.message.content.every(b=>b.type==='text') &&
    message.message.content.some(b=>b.text.search(addressToken)>=0) && !!ownerChannel()
}
export async function displayAnswer(message,send=request){
  const channel=ownerChannel()
  if(!channel || !needsReveal(message))return message
  const content=await Promise.all(message.message.content.map(async block=>({
    ...block,text:await reveal(block.text.split(addressToken),channel,send)
  })))
  return {...message,message:{...message.message,content}}
}

function withText(message,text){
  const {event}=message
  return {...message,event:{...event,delta:{...event.delta,text}}}
}

// Transform only the stdout iterator, after review, transcript and SDK
// assembly. In particular, the SDK assistant record stays pseudonymous.
export async function* ownerOutput(messages,remote=false,send=request){
  const channel=ownerChannel()
  if(!channel || remote)return yield* messages
  const stream=new AddressStream()
  let last
  async function* flush(){
    const text=await reveal(stream.push('',true),channel,send)
    if(text)yield {...withText(last,text),uuid:randomUUID()}
    last=undefined
  }
  for await(const message of messages){
    if(message.parent_tool_use_id){yield message;continue}
    const event=message.type==='stream_event'?message.event:undefined
    const delta=event?.type==='content_block_delta' && event.delta.type==='text_delta'
    if(last && (delta?event.index!==last.event.index:
      event || message.type==='assistant' || message.type==='result'))yield* flush()
    if(delta){
      last=message
      const text=await reveal(stream.push(event.delta.text),channel,send)
      if(text)yield withText(message,text)
    }else if(message.type==='result' && message.subtype==='success' && !message.is_error){
      yield {...message,result:await reveal(message.result.split(addressToken),channel,send)}
    }else yield message
  }
  if(last)yield* flush()
}
