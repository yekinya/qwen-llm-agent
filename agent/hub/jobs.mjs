import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {join} from 'node:path'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {z} from 'zod'
import {gateway} from '../model/gateway/client.mjs'
import {agent,privateDir,socketPath} from './paths.mjs'
import {sessionArgs,spokeEntries} from './view.mjs'
import {mask} from '../openclaude/src/local/privacy.mjs'

const definition=JSON.parse(readFileSync(new URL('jobs/mail-triage.json',import.meta.url)))
const insight=z.strictObject({
  id:z.int(),important:z.boolean(),needs_reply:z.boolean(),
  deadline:z.iso.datetime({offset:true}).nullable().optional(),reason:z.string().min(1).max(240)
})

export async function slotFree(client=gateway('hub')){
  try{
    const {models}=await client.request('model.status',{},{timeout:2000})
    return models.length>0&&models.every(m=>m.active===0&&m.queue===0&&m.status!=='loading')
  }catch(error){
    return ['ECONNREFUSED','ENOENT'].includes(error.code)
  }
}

export async function desktopIdle(){
  if(process.platform==='linux'){
    try{
      const {stdout}=await promisify(execFile)('/usr/bin/loginctl',
        ['show-user',String(process.getuid()),'-p','IdleHint','--value'],{timeout:2000})
      return stdout.trim()==='yes'
    }catch{return false}
  }
  try{
    const {stdout}=await promisify(execFile)('/usr/sbin/ioreg',['-c','IOHIDSystem','-d','1','-r'],{timeout:2000})
    const ns=stdout.match(/"HIDIdleTime"\s*=\s*(\d+)/)?.[1]
    return Number(ns)>=60e9
  }catch{return false}
}

function headless(command,cwd,config,prompt,signal){
  return new Promise((resolve,reject)=>{
    const child=spawn(command,['-s','developer','-a','never','-p','--verbose','--output-format','stream-json',
      '--no-session-persistence',...config,'--max-turns','40',prompt],
      {cwd,stdio:['ignore','pipe','ignore'],detached:true})
    let output='',cancelled=false
    const kill=sig=>{if(child.pid)try{process.kill(-child.pid,sig)}catch{}}
    let force
    function cancel(){
      if(cancelled)return
      cancelled=true
      kill('SIGTERM')
      force=setTimeout(()=>kill('SIGKILL'),2000)
    }
    const timer=setTimeout(cancel,600000)
    signal.addEventListener('abort',cancel,{once:true})
    child.stdout.setEncoding('utf8').on('data',chunk=>{
      if(!cancelled)output+=chunk
      if(output.length>8*1024*1024)cancel()
    })
    child.on('error',reject)
    child.on('close',code=>{
      clearTimeout(timer)
      clearTimeout(force)
      signal.removeEventListener('abort',cancel)
      try{
        if(code!==0||cancelled)throw Error()
        const result=output.trim().split('\n').reverse().map(line=>{
          try{return JSON.parse(line)}catch{return null}
        }).find(x=>x?.type==='result')
        if(!result||result.is_error)throw Error()
        resolve(result.structured_output??JSON.parse(result.result))
      }catch{reject(Error('헤드리스 작업 실패'))}
    })
  })
}

export class Jobs {
  constructor(index,{clock,dir,root=join(agent,'../.agent-local/hub/jobs'),command=join(agent,'bin/qwen'),idle=desktopIdle,free=slotFree}){
    Object.assign(this,{index,clock,root,command,idle,free})
    this.socket=socketPath(dir)
    this.definition=definition
    this.sessions=new Map()
    this.batch=[]
    this.state=index.get('job/'+definition.id)??{}
  }
  owner(session,active){
    if(active)this.sessions.set(session,this.clock()+3600000)
    else this.sessions.delete(session)
  }
  busy(){
    for(const [id,end] of this.sessions)if(this.clock()>=end)this.sessions.delete(id)
    return this.sessions.size>0
  }
  pending(){
    return this.index.db.prepare(`SELECT a.id FROM activity a LEFT JOIN insights i ON i.activity_id=a.id
      WHERE a.app=? AND a.kind=? AND i.activity_id IS NULL ORDER BY a.id LIMIT ?`)
      .pluck().all(definition.app,definition.kind,definition.limit)
  }
  status(){
    const {pending}=this.index.db.prepare(`SELECT count(*) pending FROM activity a LEFT JOIN insights i ON i.activity_id=a.id
      WHERE a.app=? AND a.kind=? AND i.activity_id IS NULL`).get(definition.app,definition.kind)
    return {id:definition.id,...this.state,running:!!this.batch.length,queued:!!this.queued,
      pending,waiting:this.waiting??null}
  }
  run(id){
    if(id!==definition.id)throw Error()
    this.queued=!!this.pending().length && !this.batch.length
    return {queued:this.queued,running:!!this.batch.length,id}
  }
  tick(spoke){
    if(this.closed||this.running)return
    this.running=this.start(spoke).catch(()=>{
      this.state.error='분류 실패 · 다음 주기에 재시도'
      this.index.set('job/'+definition.id,this.state)
    }).finally(()=>{this.running=null;this.batch=[];this.controller=null})
    return this.running
  }
  async start(spoke){
    this.waiting=null
    const ids=this.pending()
    if(!ids.length){this.queued=false;return}
    if(!spoke?.ready||!spoke.options.enabled){this.waiting='바퀴살 연결 대기';return}
    if(this.state.last_start && this.clock()-Date.parse(this.state.last_start)<definition.min_interval_seconds*1000){
      this.waiting='최소 간격 대기';return
    }
    if(this.busy()||(!this.queued&&!await this.idle())){this.waiting='오너 활동 중';return}
    if(!await this.free()||this.busy()){this.waiting='추론 슬롯 대기';return}
    if(this.closed||!spoke.ready||!spoke.options.enabled)return
    this.queued=false
    this.batch=ids
    this.controller=new AbortController()
    this.state={last_start:new Date(this.clock()).toISOString()}
    this.index.set('job/'+definition.id,this.state)
    const cwd=join(this.root,definition.id+'-'+randomUUID())
    privateDir(cwd)
    const entries=spokeEntries([spoke],(s,t)=>s.readable(t))
    const result=await headless(this.command,cwd,sessionArgs(entries,this.socket),definition.prompt,this.controller.signal)
    const rows=z.array(insight).length(ids.length).parse(result.items)
    if(new Set(rows.map(r=>r.id)).size!==ids.length||rows.some(r=>!ids.includes(r.id)))throw Error()
    const db=this.index.db
    db.transaction(()=>{
      const at=new Date(this.clock()).toISOString()
      for(const {id,...fields} of rows){
        fields.reason=mask(fields.reason)
        db.prepare('INSERT INTO insights VALUES(?,?,?)').run(id,at,JSON.stringify(fields))
        if(fields.important||fields.needs_reply||fields.deadline){
          db.prepare(`INSERT INTO pending VALUES(?,?) ON CONFLICT(activity_id) DO UPDATE SET
            fields_json=json_remove(json_patch(pending.fields_json,excluded.fields_json),'$.briefed')`).run(id,JSON.stringify(fields))
        }
      }
      this.state.last_finish=at
      this.index.set('job/'+definition.id,this.state)
    })()
  }
  async close(){
    this.closed=true
    this.controller?.abort()
    await this.running
  }
}
