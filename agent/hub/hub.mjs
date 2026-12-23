import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {agent,home,defaultHome,socketPath} from './paths.mjs'
import {listen} from './ipc.mjs'
import {Index} from './index.mjs'
import {Policy} from './policy.mjs'
import {discover,Spoke} from './spoke.mjs'
import {Assistant} from './assistant.mjs'
import {Flows} from './flows.mjs'
import {Jobs,slotFree} from './jobs.mjs'
import {Reports,lifeClient} from './reports.mjs'
import {parameters} from './tools.mjs'
import {documentWrite,enabled,spokeEntries,specs} from './view.mjs'
import {Pseudonyms,modelCall} from './pseudonym.mjs'

export class Hub {
  constructor({dir=home,plugins=join(agent,'plugins'),clock=Date.now,life=lifeClient(),jobs={},assistant={}}={}){
    const test=process.env.QWEN_SPOKE_PROFILE==='test'
    if((test && !process.env.QWEN_HUB_HOME) || ((test || process.env.MAIL_PROFILE==='test') && resolve(dir)===defaultHome))
      throw Error('테스트 바퀴살은 별도 QWEN_HUB_HOME 폴더가 필요합니다.')
    this.dir=dir
    this.clock=clock
    this.index=new Index(dir)
    this.policy=new Policy(dir)
    this.plugins=plugins
    this.spokes=new Map()
    this.views=new Map()
    this.assistant=new Assistant({spokes:this.spokes,dir,clock,handle:p=>this.handle(p),...assistant})
    this.discoverNew()
    this.jobs=new Jobs(this.index,{clock,dir,...jobs,free:async()=>await (jobs.free??slotFree)()&&!this.assistant.busy})
    this.reports=new Reports(this.index,life,clock)
    this.flows=new Flows(this)
    this.pruneAt=0
  }
  discoverNew(){
    for(const manifest of discover(this.plugins,this.spokes)){
      const s=new Spoke(manifest,this.index,this.policy,this.clock)
      s.assistant=this.assistant
      this.spokes.set(s.id,s)
    }
  }
  async tick(){
    if(this.closed)return
    // A killed CLI cannot run its SessionEnd hook.
    for(const [channel,{pid}] of this.views){
      try{process.kill(pid,0)}catch(error){if(error.code==='ESRCH')this.endView(channel)}
    }
    this.discoverNew()
    this.policy.load()
    if(this.clock()>=this.pruneAt){
      this.index.prune(this.clock())
      this.pruneAt=this.clock()+3600000
    }
    const active=[...this.spokes.values()].map(s=>s.tick())
    const mail=this.spokes.get(this.jobs.definition.app)
    if(!mail?.options.enabled)this.jobs.controller?.abort()
    if(!this.policy.error){
      const interactive=[...this.spokes.values()].filter(s=>s.capabilities?.includes('assistant'))
      if(interactive.length)await Promise.all(interactive.map(s=>s.running))
      if(!this.assistant.busy)this.jobs.tick(mail)
      await Promise.all(active)
      await this.flows.tick()
      this.reports.tick(this.policy.value.report,id=>this.spokes.get(id)?.options.enabled)
    }
    else await Promise.all(active)
  }
  endView(channel){
    this.views.get(channel)?.table.close()
    this.views.delete(channel)
  }
  async handle({op,args={}}){
    if(this.closed)throw Error()
    switch(op){
      case 'assistant_tool':return this.assistant.tool(args)
      case 'model_call':{
        const {channel,pid,packet}=args
        if(typeof channel!=='string'||!/^[a-f0-9]{32}$/.test(channel)||!Number.isSafeInteger(pid)||pid<=1)throw Error()
        let view=this.views.get(channel)
        if(!view){
          view={pid,table:new Pseudonyms()}
          this.views.set(channel,view)
        }
        if(view.pid!==pid)throw Error()
        return modelCall(view.table,p=>this.handle(p),packet)
      }
      case 'model_reveal':{
        const {channel,pid,text}=args
        if(typeof text!=='string')throw Error()
        const view=this.views.get(channel)
        return {text:view && view.pid===pid?view.table.reveal(text):text}
      }
      case 'model_end':
        this.endView(args.channel)
        return {ok:true}
      case 'spoke_tools':{
        const include=(s,t)=>!(s.id==='documents'&&t.name==='assistant_reply')&&
          (!args.job||s.id===this.jobs.definition.app&&s.readable(t))
        return specs(spokeEntries(this.spokes.values(),include))
      }
      case 'spoke_call':{
        const s=this.spokes.get(args.app)
        if(!enabled(s) || !s.tools.has(args.tool))throw Error('offline')
        if(s.id==='documents'&&(args.tool==='assistant_reply'||args.input?.session_hint))throw Error('private')
        const response=await s.invoke(args.tool,args.input,args.approved)
        if(args.tool==='changes_list'&&s.id==='documents'){
          const data=response.structuredContent
          data?.changes?.forEach(e=>{if(e.kind.startsWith('assistant.'))e.fields={}})
          if(data)response.content=[{type:'text',text:JSON.stringify(data)}]
        }
        return response
      }
      case 'window_show':{
        if(!['mail','contacts','calendar'].includes(args.view))throw Error()
        const s=this.spokes.get(args.view)??this.spokes.get('mail')
        if(!s?.options.enabled)throw Error()
        if(!s.ready)await s.tick()
        if(!s.ready||!s.capabilities.includes('window'))throw Error()
        await s.call('window_show',{view:args.view})
        return {ok:true}
      }
      case 'owner':
        if(!/^[\w-]{1,128}$/.test(args.session)||typeof args.active!=='boolean')throw Error()
        this.jobs.owner(args.session,args.active)
        return {ok:true}
      case 'delivery':
        return {at:!this.policy.error && this.policy.value.report.messenger && !this.reports.muted ? (this.reports.delivery??0) : 0}
      case 'approval':{
        for(const s of this.spokes.values()){
          if(!enabled(s)||!s.manifest.prefix||!args.name.startsWith(s.manifest.prefix))continue
          const tool=s.tools.get(args.name.slice(s.manifest.prefix.length))
          const approval=tool?._meta?.['qwen/approval']??'owner'
          if(approval==='session'&&s.id==='documents'&&documentWrite(tool.name)&&
            this.assistant.ownsDocument(s,args.cwd,args.session_id))return {approval:'none'}
          return {approval}
        }
        return {}
      }
    }
    const data=parameters(op,args)
    switch(op){
      case 'hub_status':return {spokes:[...this.spokes.values()].map(s=>s.status()),
        warnings:[this.index.warning,this.policy.error,this.reports.error].filter(Boolean)}
      case 'hub_activity':return {activity:this.index.query(data.batch?{ids:this.jobs.batch,limit:100}:data)}
      case 'hub_search':return {items:this.index.query(data)}
      case 'hub_policy_get':return {policy:this.policy.value,error_message:this.policy.error}
      case 'hub_policy_set':
        this.policy.load()
        if(this.policy.error)throw Error()
        this.policy.update(data.policy)
        await this.tick()
        return {policy:this.policy.value}
      case 'hub_jobs':return {jobs:[this.jobs.status()]}
      case 'hub_job_run':return this.jobs.run(data.id)
    }
  }
  async start(){
    this.stopListening=await listen(payload=>this.handle(payload),socketPath(this.dir))
    const step=()=>this.tick().catch(()=>{console.error('허브 주기 작업 실패')})
    this.timer=setInterval(step,5000)
    await step()
  }
  async close(){
    if(this.closed)return
    this.closed=true
    for(const channel of this.views.keys())this.endView(channel)
    clearInterval(this.timer)
    await this.flows.close()
    await this.assistant.close()
    await Promise.all([this.stopListening?.(),this.jobs.close(),this.reports.running,
      ...[...this.spokes.values()].map(s=>s.close())])
    this.index.close()
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  process.umask(0o077)
  const parent=process.ppid
  const hub=new Hub()
  const stop=()=>hub.close().catch(()=>{process.exitCode=1})
  process.once('SIGTERM',stop)
  process.once('SIGINT',stop)
  if(hub.reports.life)setInterval(()=>{if(process.ppid!==parent)stop()},5000).unref()
  await hub.start()
}
