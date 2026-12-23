import {connect} from 'node:net'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {EventEmitter} from 'node:events'
import {paths} from './paths.mjs'
import {C,ERROR,PUSH,Wire,hello,authProof,keys,proof,equal} from './protocol.mjs'

export class Client extends EventEmitter{
  constructor({kind='session',dir,dial=connect}={}){
    super()
    this.kind=kind
    this.paths=paths(dir)
    this.dial=dial
    this.rid=0
    this.pending=new Map()
  }
  next(){
    do{this.rid=(this.rid+1)>>>0}while(!this.rid||this.pending.has(this.rid))
    return this.rid
  }
  async open(){
    if(this.closed)throw Error('gateway closed')
    if(!this.opening)this.opening=this.handshake().catch(error=>{
      this.opening=null
      this.socket?.destroy()
      throw error
    })
    return this.opening
  }
  async handshake(){
    const token=readFileSync(this.paths.token)
    const intro=hello(this.kind),wire=new Wire()
    const socket=this.socket=this.dial(this.paths.socket)
    this.wire=wire
    let failure=Error('gateway disconnected')
    socket.on('error',err=>{failure=err})
    socket.on('data',chunk=>{
      try{wire.feed(chunk,frame=>this.receive(frame))}
      catch(e){failure=e;socket.destroy()}
    })
    socket.once('close',()=>{
      if(this.socket!==socket)return
      clearInterval(this.heartbeat)
      this.opening=null
      for(const [rid,p] of this.pending){
        if(!p.stream||this.closed||p.replaying)this.finish(rid,failure)
        else p.replaying=true
      }
      if(this.pending.size)this.open().catch(e=>{
        for(const rid of this.pending.keys())this.finish(rid,e)
      })
    })
    const welcome=await this.send(C.hello,intro)
    if(!equal(welcome.proof,proof(token,intro.cn,welcome.sn)))throw Error('gateway proof')
    wire.secure(keys(token,intro.cn,welcome.sn))
    const auth=this.kind==='session'?{}:{proof:authProof(readFileSync(this.paths.admin),intro,welcome.sn)}
    await this.send(C.auth,auth)
    const prior=this.welcome
    this.welcome=welcome
    this.heartbeat=setInterval(()=>{
      this.send(C.ping,{}).catch(()=>socket.destroy())
    },welcome.heartbeatMs).unref()
    const last={}
    for(const [rid,p] of this.pending)if(p.replaying)last[rid]=p.seq
    if(Object.keys(last).length){
      try{
        await this.send(C.resume,{conn:prior.conn,resumeKey:prior.resumeKey,last})
      }catch{}
      // A disconnected stream is cancelled server side. Only buffered terminal
      // records can complete it. Never re-submit the original generation.
      for(const rid of Object.keys(last)){
        const p=this.pending.get(+rid)
        if(p)p.timer=setTimeout(()=>this.finish(+rid,Error('resume incomplete')),2000)
      }
    }
    if(this.subscribed)await this.send(C.sub,{subscribe:true})
    if(!this.pending.size)socket.unref()
    return welcome
  }
  finish(rid,error,result){
    const p=this.pending.get(rid)
    if(!p)return
    clearTimeout(p.timer)
    this.pending.delete(rid)
    p.signal?.removeEventListener('abort',p.abort)
    if(!this.pending.size)this.socket.unref()
    if(error)p.reject(error)
    else p.resolve(result)
  }
  receive({op,rid,kind,body}){
    if(kind===PUSH)return this.emit('status',body)
    const p=this.pending.get(rid)
    if(!p)return
    if(kind===ERROR)return this.finish(rid,Object.assign(Error(body.message),{code:body.code,retryMs:body.retryMs}))
    if(p.stream){
      if(op===C['gen.start']){
        p.accepted=body
        p.accept?.(body)
        return
      }
      if(op===C['gen.delta']&&body.seq===p.seq+1){
        p.seq++
        p.delta?.(body)
        return
      }
      if(op!==C['gen.end']||body.seq!==undefined&&body.seq!==p.seq)return this.finish(rid,Error('stream sequence'))
      return this.finish(rid,null,{...body,...p.accepted})
    }
    if(op!==p.op)throw Error('unexpected response')
    this.finish(rid,null,body)
  }
  send(op,body,options={}){
    const rid=this.next()
    if(this.socket.destroyed)return Promise.reject(Error('gateway disconnected'))
    return new Promise((resolve,reject)=>{
      const {signal}=options
      signal?.throwIfAborted()
      const frame=this.wire.encode(op,rid,body)
      const p={op,resolve,reject,seq:0,...options}
      this.pending.set(rid,p)
      p.abort=()=>{
        if(p.stream&&!this.socket.destroyed)this.send(C['gen.cancel'],{rid}).catch(()=>{})
        this.finish(rid,signal.reason)
      }
      signal?.addEventListener('abort',p.abort,{once:true})
      if(!p.stream)p.timer=setTimeout(()=>this.finish(rid,Error('gateway timeout')),options.timeout??10000)
      this.socket.ref()
      this.socket.write(frame)
    })
  }
  async request(name,body={},options){
    await this.open()
    const result=await this.send(C[name],body,options)
    if(name==='sub')this.subscribed=result.subscribed
    return result
  }
  async generate(body,options={}){
    await this.open()
    return this.send(C['gen.start'],body,{...options,stream:true})
  }
  close(){
    this.closed=true
    clearInterval(this.heartbeat)
    this.socket?.destroy()
  }
}

const pool=globalThis[Symbol.for('qwen.gateway.clients')]??=new Map()
export function gateway(kind='session'){
  if(!pool.has(kind))pool.set(kind,new Client({kind}))
  return pool.get(kind)
}
function usage(u){
  return {prompt_tokens:u.prompt,completion_tokens:u.completion,total_tokens:u.prompt+u.completion,
    prompt_tokens_details:{cached_tokens:u.cached}}
}
function fragment({kind,value}){
  if(kind==='reasoning')return {reasoning_content:value}
  if(kind==='tool_call')return {tool_calls:[value]}
  return {content:value}
}
export async function gatewayResponse(body,signal,client=gateway()){
  const id='chatcmpl-'+randomUUID()
  let model=body.model
  const accept=row=>{model=row.model}
  if(!body.stream){
    const message={role:'assistant',content:''}
    const result=await client.generate(body,{accept,signal,delta:part=>{
      if(part.kind==='tool_call'){
        const call=part.value
        const tool=(message.tool_calls??=[])[call.index??0]??={type:'function',function:{name:'',arguments:''}}
        if(call.id)tool.id=call.id
        tool.function.name+=call.function?.name??''
        tool.function.arguments+=call.function?.arguments??''
      }else{
        const field=part.kind==='text'?'content':'reasoning_content'
        message[field]=(message[field]??'')+part.value
      }
    }})
    return Response.json({id,model,choices:[{index:0,message,finish_reason:result.stop}],usage:usage(result.usage)})
  }
  const controller=new AbortController(),encoder=new TextEncoder()
  const stream=new ReadableStream({
    start(out){
      const write=(delta,finish_reason=null,stats)=>out.enqueue(encoder.encode('data: '+JSON.stringify({
        id,model,choices:[{index:0,delta,finish_reason}],usage:stats})+'\n\n'))
      client.generate(body,{signal:signal?AbortSignal.any([signal,controller.signal]):controller.signal,
        accept,delta:part=>write(fragment(part))}).then(end=>{
        write({},end.stop,usage(end.usage))
        out.enqueue(encoder.encode('data: [DONE]\n\n'))
        out.close()
      }).catch(e=>out.error(e))
    },
    cancel(){controller.abort()}
  })
  return new Response(stream,{headers:{'Content-Type':'text/event-stream'}})
}
