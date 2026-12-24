import {request} from 'node:http'
import {spawn,execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {chmodSync,lstatSync,unlinkSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {connect} from 'node:net'
import {once} from 'node:events'
import {agent} from '../../hub/paths.mjs'
import {loadConfig,modelProfile,reasoningFor,reasoningFields} from '../model-config.mjs'

export function profile(config,id,mode='solo'){
  const p=modelProfile({...process.env,QWEN4_MANAGED_MODEL:id},mode,config)
  const {engine,alias,socket}=p.connector
  return {id,engine,alias,socket,name:config.models[id].label,context:p.context,
    concurrency:p.concurrency,reasoning:reasoningFor(p.reasoning,engine)}
}

// Request bodies and engine diagnostics can contain owner data. Never forward
// raw exceptions, HTTP errors, stdout or stderr to the log or status channel.
export function engineRequest(socketPath,path,body,signal,createConnection){
  if(typeof socketPath!=='string'||!socketPath.startsWith('/')||!socketPath.endsWith('.sock'))
    throw Error('engine socket required')
  return new Promise((resolve,reject)=>{
    const req=request({socketPath,path,signal,method:body?'POST':'GET',createConnection,
      headers:{'Content-Type':'application/json',Connection:'close'}},res=>{
      if(res.statusCode===200)return resolve(res)
      res.destroy()
      reject(Error('HTTP '+res.statusCode))
    })
    req.once('error',reject)
    req.end(body&&JSON.stringify(body))
  })
}
async function json(res){
  let data=''
  for await(const chunk of res.setEncoding('utf8')){
    data+=chunk
    if(data.length>1024*1024)throw Error('oversize')
  }
  return JSON.parse(data)
}
export async function prepare(body,p,count){
  const {effort,role,budget,inputLimit,summaryContext,...data}=body
  const thinking=effort===undefined?p.reasoning.default:effort
  const fields=reasoningFields(p.reasoning,thinking)
  if(effort!==undefined||fields.chat_template_kwargs){
    delete data.reasoning_effort
    if(data.chat_template_kwargs){
      const {reasoning_effort,enable_thinking,...extra}=data.chat_template_kwargs
      fields.chat_template_kwargs={...extra,...fields.chat_template_kwargs}
    }
  }
  Object.assign(data,fields,{model:p.alias})
  if(Number.isSafeInteger(budget)&&budget>=0){
    data[p.engine==='splash'?'thinking_token_budget':'reasoning_budget_tokens']=budget
    if(p.reasoning.transport==='enable-thinking'&&thinking==='server')data.reasoning_format='deepseek'
  }
  if(inputLimit!==undefined){
    const used=await count('/v1/chat/completions/'+(p.engine==='splash'?'count_tokens':'input_tokens'),data)
    if(!Number.isSafeInteger(used)||used<0)throw Error('count')
    const max=Math.min(inputLimit,p.context-1)
    if(used>max)throw Object.assign(Error('prompt is too long: '+used+' tokens > '+max),{code:'context'})
    if(summaryContext)data.max_completion_tokens=Math.min(data.max_completion_tokens,Math.min(p.context,summaryContext)-used)
  }
  return {...data,stream:true,stream_options:{...data.stream_options,include_usage:true}}
}

export async function generate(engine,body,signal,delta){
  const send=(path,data)=>engineRequest(engine.socketPath,path,data,signal,engine.createConnection)
  const data=await prepare(body,engine.props,async(path,data)=>(await json(await send(path,data))).input_tokens)
  const start=performance.now()
  const res=await send('/v1/chat/completions',data)
  let partial='',stop,first,usage={},tps
  function emit(kind,value){
    first??=performance.now()
    delta({kind,value})
  }
  for await(const chunk of res.setEncoding('utf8')){
    const lines=(partial+chunk).split('\n')
    partial=lines.pop()
    if(partial.length>2**20)throw Error('oversize')
    for(const line of lines){
      if(!line.startsWith('data:'))continue
      const raw=line.slice(5).trim()
      if(raw==='[DONE]'){
        const metric=value=>Number.isFinite(value)&&value>=0?value:0
        const completion=metric(usage.completion_tokens)
        return {stop:stop??'stop',usage:{prompt:metric(usage.prompt_tokens),
          cached:metric(usage.prompt_tokens_details?.cached_tokens??usage.cached_tokens),completion,
          tps:metric(tps)||Math.round(completion*1000/Math.max(1,performance.now()-start)),ttftMs:Math.round((first??performance.now())-start)}}
      }
      const row=JSON.parse(raw)
      if(row.error)throw Error('engine')
      usage=row.usage??usage
      tps=row.timings?.predicted_per_second??tps
      const choice=row.choices?.[0],d=choice?.delta
      stop=choice?.finish_reason??stop
      if(d?.reasoning_content)emit('reasoning',d.reasoning_content)
      if(d?.content)emit('text',d.content)
      for(const call of d?.tool_calls??[])emit('tool_call',call)
    }
  }
  throw Error('truncated')
}

export async function removeStaleSocket(path){
  const old=lstatSync(path,{throwIfNoEntry:false})
  if(!old)return
  if(!old.isSocket()||old.uid!==process.getuid())throw Error('socket conflict')
  const probe=connect(path)
  try{
    await once(probe,'connect')
    throw Error('socket busy')
  }catch(e){
    if(e.code!=='ECONNREFUSED')throw e
    if(lstatSync(path).ino!==old.ino)throw Error('socket replaced')
    unlinkSync(path)
  }finally{probe.destroy()}
}

export async function startEngine(dir,id,mode,onDeath){
  const config=loadConfig(),props=profile(config,id,mode)
  const socketPath=join(dir,props.socket)
  const args=execFileSync('/usr/bin/python3',['-IB',join(agent,'model/model_config.py'),'serve-args',id],{
    env:{...process.env,QWEN_MEMORY_MODE:mode,QWEN4_SERVE_ENGINE:props.engine,QWEN_ENGINE_SOCKET:socketPath},
    encoding:'utf8',stdio:['ignore','pipe','ignore']}).split('\0')
  args.pop()
  if(args.shift()!==props.engine)throw Error('config')
  await removeStaleSocket(socketPath)
  const child=spawn(props.engine==='splash'?'/opt/homebrew/bin/splash':join(agent,'../runtime/llama-server'),args,
    {cwd:join(agent,'..'),stdio:'ignore'})
  let dead=false,stopping=false
  const exited=new Promise(resolve=>{
    child.once('error',resolve)
    child.once('exit',resolve)
  }).then(()=>{
    dead=true
    if(!stopping)onDeath()
  })
  async function close(){
    stopping=true
    if(!dead)child.kill('SIGTERM')
    const timer=setTimeout(()=>{if(!dead)child.kill('SIGKILL')},15000)
    try{await exited}finally{clearTimeout(timer)}
  }
  const get=async path=>json(await engineRequest(socketPath,path,null,AbortSignal.timeout(2000)))
  try{
    const deadline=Date.now()+180000
    while(Date.now()<deadline&&!dead){
      await delay(400)
      try{
        if(props.engine==='splash'){
          if((await get('/ready')).status!=='ready')continue
          const row=(await get('/v1/models')).data.find(row=>row.id===props.alias&&row.owned_by==='splash')
          if(!row)continue
          if(row.max_model_len>0)props.context=row.max_model_len
          const status=await get('/status').catch(()=>null)
          const slots=status?.memory_plan?.budget?.concurrent_requests
          if(Number.isSafeInteger(slots)&&slots>0)props.concurrency=Math.min(props.concurrency,slots)
        }else{
          const row=await get('/props')
          if(row.model_alias!==props.alias)continue
          if(row.default_generation_settings?.n_ctx>0)props.context=row.default_generation_settings.n_ctx
          if(row.total_slots>0)props.concurrency=Math.min(props.concurrency,row.total_slots)
        }
        chmodSync(socketPath,0o600)
        if(!dead)return {props,socketPath,close}
      }catch{}
    }
    throw Error('startup')
  }catch(error){await close();throw error}
}
