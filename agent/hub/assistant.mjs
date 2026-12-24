import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {createInterface} from 'node:readline'
import {setTimeout as delay} from 'node:timers/promises'
import Ajv from 'ajv'
import {z} from 'zod'
import {clean} from './proxy.mjs'
import {documentTool,documentWrite,enabled,prefix,spokeEntries,specs,sessionArgs} from './view.mjs'
export {createAssistantServer} from './proxy.mjs'
import {agent,privateDir,socketPath} from './paths.mjs'
import {slotFree} from './jobs.mjs'
import {tools} from './tools.mjs'
import {appId} from './policy.mjs'
import {Pseudonyms} from './pseudonym.mjs'
import {AddressStream} from './address-token.mjs'
import {localizeDates} from './dates.mjs'

const definition=JSON.parse(readFileSync(new URL('./jobs/assistant.json',import.meta.url)))
const ajv=new Ajv({strict:false,addUsedSchema:false})
const fields=z.object({
  request_id:z.uuid(),conversation_id:z.string().regex(/^[\w-]{1,128}$/),
  task:z.enum(['chat','summarize','reply_draft']),text:z.string().max(16000),
  context:z.record(z.string(),z.unknown())
})
const proposal=z.strictObject({app:appId,tool:z.string().regex(/^[\w-]{1,100}$/),
  args:z.record(z.string(),z.unknown()),label:z.string().trim().min(1).max(120).regex(/^[^\r\n\0]+$/)})
const mailActions=new Set(['messages_archive','messages_move','messages_flag','messages_mark_read',
  'messages_junk','messages_trash','compose_open'])
const progress=new Map(Object.entries({
  documents__document_session_open:'문서 여는 중',documents__document_session_tools:'편집 방법 확인 중',
  documents__document_session_read:'문서 읽는 중',documents__document_session_view:'화면 확인 중',
  documents__document_session_apply:'변경 적용 중',documents__document_session_save:'새 버전 저장 중',
  documents__document_session_close:'문서 작업 마치는 중',
  mail__messages_search:'메일 검색 중',mail__messages_read:'메일 읽는 중',
  mail__threads_get:'메일 대화 확인 중',mail__bodies_fetch:'메일 본문 받는 중',
  mail__folders_list:'메일상자 확인 중',mail__attachments_list:'첨부 파일 확인 중',
  hub_search:'색인 검색 중',hub_activity:'최근 활동 확인 중',propose_action:'작업 제안 준비 중'
}))
const mailRef=value=>typeof value==='string' && /^mail:[^:]+:.+$/.test(value)
const readable=(s,t)=>s.readable(t)||(s.id==='mail' && t?.name==='bodies_fetch' &&
  t._meta?.['qwen/approval']==='none' && !t.annotations?.destructiveHint)
function eligible(origin,s,t){
  if(!t || t.annotations?.readOnlyHint!==false || !/^[\w-]+$/.test(t.name))return false
  if(t._meta?.['qwen/workflow'] || /^(assistant_reply|sync_run|watch_)/.test(t.name))return false
  if(s.id!==origin && !['window_show','compose_open'].includes(t.name))return false
  if(s.id==='mail' && s.id===origin && !mailActions.has(t.name))return false
  const approval=t._meta?.['qwen/approval']
  return approval==='none' || (s.id===origin && approval==='owner')
}

// Expose a session-scoped MCP view. Neither --allowedTools nor an approval of
// "none" alone prevents calling a mutation from an unattended CLI.
function catalog(spokes,origin){
  const actions=[]
  const entries=spokeEntries(spokes.values(),(s,tool)=>{
    if(s.id==='documents'&&documentTool(tool.name))
      return origin==='documents'&&tool._meta?.['qwen/approval']===(documentWrite(tool.name)?'session':'none')
    if(readable(s,tool))return true
    if(eligible(origin,s,tool))actions.push({app:s.id,tool:tool.name,args:tool.inputSchema})
    return false
  })
  const open=entries.get('documents__document_session_open')
  if(open){
    open.spec.description='현재 문서 세션 열기. id에 context.document_id를 사용한다.'
    open.spec.inputSchema=z.toJSONSchema(z.strictObject({id:z.string().min(1)}))
  }
  for(const [name,[description,shape,approval]] of Object.entries(tools)){
    if(approval && approval!=='none')continue
    entries.set(name,{spec:{name,description,inputSchema:z.toJSONSchema(z.strictObject(shape)),
      annotations:{readOnlyHint:true},_meta:{'qwen/approval':'none'}}})
  }
  entries.set('propose_action',{spec:{name:'propose_action',
    description:'오너에게 버튼을 제안합니다. 실행하지 않습니다. 제안할 수 있는 앱과 인자 형식 '+JSON.stringify(actions),
    inputSchema:z.toJSONSchema(proposal),annotations:{readOnlyHint:false,destructiveHint:false},
    _meta:{'qwen/approval':'none'}}})
  return entries
}

export class Assistant {
  constructor({spokes,handle,dir,command=join(agent,'bin/qwen'),root=join(agent,'../.agent-local/hub/assistant'),
    free=slotFree,clock=Date.now,idleMs=600000,retryMs=1000}){
    Object.assign(this,{spokes,handle,command,root,free,clock,idleMs,retryMs})
    this.socket=socketPath(dir)
    this.sessions=new Map()
    this.pending=new Map()
    this.delivering=new Set()
    this.seen=new Map()
  }
  get busy(){return this.pending.size>0}

  accept(spoke,event){
    if(this.closed||!spoke.capabilities?.includes('assistant'))return
    const id=event.fields?.request_id
    if(event.kind==='assistant.cancel'){
      const job=this.pending.get(id)
      if(job?.spoke===spoke)this.finish(job,'취소됨')
      return
    }
    if(event.kind!=='assistant.request')return
    // A cursor reset must not re-run a month of previous conversations.
    const now=this.clock()
    if(event.at && now-Date.parse(event.at)>30000)return
    for(const [key,at] of this.seen)if(now-at>60000)this.seen.delete(key)
    const parsed=fields.safeParse(event.fields)
    if(!parsed.success || this.pending.has(id) || this.seen.has(id))return
    this.seen.set(id,now)
    const job={id,spoke,input:parsed.data,actions:[],stream:new AddressStream(),announced:[],sent:Promise.resolve(),abort:new AbortController()}
    this.pending.set(id,job)
    job.timeout=setTimeout(()=>this.finish(job,'응답 시간이 초과되었습니다.'),600000)
    if(this.running)this.waiting(job)
    this.pump()
  }
  waiting(job){
    if(!job.waiting){
      job.waiting=true
      // Older summary and draft clients use the queue marker to extend their timeout.
      this.send(job,job.input.task==='chat'?{status:'대기 중'}:{delta:'대기 중'})
    }
  }
  async pump(){
    if(this.running||this.closed)return
    const job=this.pending.values().next().value
    if(!job)return
    this.running=job
    try{
      while(!job.ended && !await this.free()){
        if(job.ended)return
        this.waiting(job)
        await delay(this.retryMs,null,{signal:job.abort.signal})
      }
      if(job.ended)return
      const session=this.session(job)
      clearTimeout(session.idle)
      session.current=job
      job.session=session
      const {text,task,context}=job.input
      // Starting the CLI and the model's first decision took 8.4 s in a live
      // probe with nothing on screen. Acknowledge the request at once.
      if(task==='chat')this.send(job,{status:'요청을 확인하고 있습니다'})
      const input={app:job.spoke.id,task,text,context}
      if(job.spoke.id==='documents'){
        const {session_hint,...visible}=context
        input.context=visible
      }
      session.child.stdin.write(JSON.stringify({type:'user',session_id:'',parent_tool_use_id:null,
        message:{role:'user',content:job.spoke.id==='documents'?JSON.stringify(session.table.protect(input)):clean(input)}})+'\n')
    }catch{this.finish(job,'답변을 시작하지 못했습니다.')}
  }
  session(job){
    const id=job.input.conversation_id,origin=job.spoke.id
    const old=this.sessions.get(id)
    if(old){
      if(old.origin!==origin)throw Error()
      return old
    }
    const cwd=join(this.root,id)
    privateDir(cwd)
    const entries=catalog(this.spokes,origin)
    const token=randomUUID()
    const child=spawn(this.command,['-s','developer','-a','never','-p','--verbose','--input-format','stream-json',
      '--output-format','stream-json','--include-partial-messages','--no-session-persistence','--max-turns','40',
      ...sessionArgs(entries,this.socket,token),
      '--append-system-prompt',origin==='documents'?definition.documents:definition.prompt],{cwd,detached:true,stdio:['pipe','pipe','ignore']})
    const session={child,id,origin,entries,token,table:new Pseudonyms()}
    this.sessions.set(id,session)
    const failed=()=>{
      if(session.current)this.finish(session.current,'답변 연결이 끊겼습니다.')
      this.stop(session)
    }
    child.on('error',failed)
    child.stdin.on('error',failed)
    child.once('close',()=>{session.exited=true;clearTimeout(session.force);failed()})
    createInterface({input:child.stdout}).on('error',failed).on('line',line=>{
      let msg
      try{msg=JSON.parse(line)}catch{return}
      if(session.current)this.output(session.current,msg)
    })
    return session
  }
  stop(session){
    if(!session||this.sessions.get(session.id)!==session)return
    this.sessions.delete(session.id)
    session.table.close()
    clearTimeout(session.idle)
    if(session.exited||!session.child.pid)return
    const kill=signal=>{try{process.kill(-session.child.pid,signal)}catch{}}
    kill('SIGTERM')
    session.force=setTimeout(()=>kill('SIGKILL'),2000)
  }
  output(job,msg){
    if(job.ended||msg?.parent_tool_use_id)return
    if(msg?.type==='result'){
      if(msg.is_error || (msg.subtype && msg.subtype!=='success'))return this.finish(job,'답변을 완료하지 못했습니다.')
      const result=!job.partial && typeof msg.result==='string'?msg.result:''
      if(!job.partial&&!result&&!job.actions.length)return this.finish(job,'답변을 받지 못했습니다.')
      this.finish(job,undefined,result)
      return
    }
    if(msg?.type!=='stream_event')return
    const {type,content_block:block,delta}=msg.event??{}
    if(type==='content_block_start' && block?.type==='tool_use' && typeof block.name==='string'){
      const name=block.name.startsWith(prefix)?block.name.slice(prefix.length):block.name
      job.announced.push(name)
      this.progress(job,name)
      return
    }
    if(type!=='content_block_delta'||delta?.type!=='text_delta'||!delta.text||typeof delta.text!=='string')return
    job.partial=true
    this.flush(job,delta.text)
  }
  progress(job,name){
    const status=progress.get(name)??(name.startsWith('contacts__')?'연락처 확인 중':
      name.startsWith('calendar__')?'일정 확인 중':'자료 확인 중')
    this.send(job,{status})
  }
  flush(job,text,final=false){
    // Split before batching, so a token spanning the 200th character
    // reaches the session table intact. Plain prose still streams at once.
    let delta=''
    for(const [i,part] of job.stream.push(text,final).entries()){
      if(i%2){
        const address=job.session.table.reveal(part)
        if(delta && delta.length+address.length>200){
          this.send(job,{delta})
          delta=''
        }
        if(address.length>200)this.send(job,{delta:address})
        else delta+=address
        continue
      }
      delta+=part
      while(delta.length>200){
        const end=/[\uD800-\uDBFF]/.test(delta[199])?199:200
        this.send(job,{delta:delta.slice(0,end)})
        delta=delta.slice(end)
      }
    }
    if(delta)this.send(job,{delta})
  }
  send(job,packet){
    job.sent=job.sent.then(async()=>{
      if(job.failed || (job.cancelled&&!packet.done))return
      const result=await job.spoke.call('assistant_reply',{request_id:job.id,...packet})
      if(result?.delivered===false)throw Error()
    }).catch(()=>{
      job.failed=true
      this.finish(job,'응답을 전달하지 못했습니다.')
    })
  }
  finish(job,error,result=''){
    if(job.ended)return
    job.ended=true
    job.abort.abort()
    clearTimeout(job.timeout)
    const session=job.session
    if(session){
      session.current=null
      if(error)this.stop(session)
      else session.idle=setTimeout(()=>this.stop(session),this.idleMs)
    }
    job.cancelled=!!error
    if(!error)this.flush(job,result,true)
    this.send(job,error?{done:true,error}:{done:true,actions:job.actions})
    this.delivering.add(job.sent)
    job.sent.finally(()=>this.delivering.delete(job.sent))
    this.pending.delete(job.id)
    if(this.running===job){
      this.running=null
      queueMicrotask(()=>this.pump())
    }
    return job.sent
  }
  // PreToolUse on the private CLI sees the conversation directory and
  // requested ID. Actual dispatch below separately verifies the bearer token.
  ownsDocument(spoke,cwd,id){
    const job=this.running
    return !!id&&job?.spoke===spoke&&job.session?.origin==='documents'&&
      job.document===id&&cwd===join(this.root,job.session.id)
  }
  async tool({token,name,input={}}){
    const session=[...this.sessions.values()].find(s=>s.token===token)
    if(!session)throw Error()
    if(name===undefined)return specs(session.entries)
    const job=session.current,entry=session.entries.get(name)
    if(!job||!entry||!enabled(job.spoke))throw Error()
    input=session.table.restore(input)
    // Non-streaming retries can dispatch a tool without a block start.
    const announced=job.announced.indexOf(name)
    if(announced<0)this.progress(job,name)
    else job.announced.splice(announced,1)
    if(name==='propose_action'){
      const {app,tool,args,label}=proposal.parse(input)
      const s=this.spokes.get(app),target=s?.tools.get(tool)
      if(job.input.task!=='chat'||job.actions.length>=16||!enabled(s)||!eligible(session.origin,s,target)||
        !target.inputSchema||!ajv.validate(target.inputSchema,args))throw Error()
      // The spoke's generic ID schema also accepts thread and attachment IDs.
      if(app==='mail' && (args.ids?.some(id=>!mailRef(id)) ||
        (args.reply_to_id!==undefined&&!mailRef(args.reply_to_id))))throw Error()
      const action={tool:app===session.origin?tool:app+'.'+tool,args,label}
      if(!job.actions.some(a=>a.tool===action.tool && isDeepStrictEqual(a.args,args)))job.actions.push(action)
      return {proposed:true}
    }
    const protect=data=>localizeDates(session.table.protect(data))
    if(!entry.app)return protect(await this.handle({op:name,args:input}))
    const s=this.spokes.get(entry.app)
    if(!enabled(s))throw Error()
    if(s.id==='documents'&&documentTool(entry.tool)){
      const {document_id,session_hint}=job.input.context
      const tool=entry.tool,write=documentWrite(tool)
      if(session.origin!=='documents'||s!==job.spoke||job.input.task!=='chat'||!document_id||!session_hint||
        s.tools.get(tool)?._meta?.['qwen/approval']!==(write?'session':'none'))throw Error()
      if(tool==='document_session_open'){
        // Never accept a model-selected window, file or previous request.
        if(job.document||input.id!==document_id||Object.keys(input).some(k=>k!=='id'))throw Error()
        input={id:document_id,session_hint}
      }else if(!job.document||input.session_id!==job.document)throw Error()
      const response=await s.invoke(tool,input,write)
      if(job.ended)throw Error()
      const data=response.structuredContent
      if(!response.isError){
        if(tool==='document_session_open'){
          if(!data?.session_id||typeof data.session_id!=='string')throw Error()
          job.document=data.session_id
        }
        if(tool==='document_session_close')job.document=null
      }
      if(data?.summary||response.isError)this.send(job,{status:String(response.isError?'작업 실패':data.summary).replace(/[\r\n]/g,' ').slice(0,120)})
      return {mcp:protect(response)}
    }
    if(!readable(s,s.tools.get(entry.tool)))throw Error()
    const data=await s.call(entry.tool,input)
    if(entry.tool==='changes_list'){
      // Never feed another conversation's text back to the model.
      for(const key of ['changes','items'])if(Array.isArray(data[key]))
        data[key]=data[key].filter(e=>!e.kind?.startsWith('assistant.'))
    }
    return protect(data)
  }
  async close(){
    this.closed=true
    for(const job of this.pending.values())this.finish(job,'취소됨')
    for(const session of this.sessions.values())this.stop(session)
    await Promise.all(this.delivering)
  }
}
