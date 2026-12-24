import {profile,generate} from './engines.mjs'

const failure=(code='engine',message='모델 처리 실패')=>({code,message})
export class Scheduler {
  constructor(read,start,notify,clock=Date.now){
    this.read=read
    this.start=start
    this.notify=notify
    this.clock=clock
    this.states=new Map()
    this.refresh()
  }
  refresh(){
    this.config=this.read()
    for(const [id,state] of this.states)if(!Object.hasOwn(this.config.models,id)&&!state.engine)this.states.delete(id)
    for(const [id,state] of this.states)if(this.config.models[id]?.enabled===false&&!state.engine)this.states.delete(id)
    for(const id of Object.keys(this.config.models)){
      if(this.config.models[id].enabled===false)continue
      if(!this.states.has(id))this.states.set(id,{id,status:'stopped',queue:[],running:new Set()})
    }
  }
  get main(){return this.states.get(this.config.default)}
  resolve(name){
    const id=Object.keys(this.config.models).find(k=>k===name||this.config.models[k].aliases.includes(name))
    if(id&&this.config.models[id].enabled===false)return {state:this.main,warning:'disabled model: '+id}
    return {state:this.states.get(id)??this.main,...(!id&&name?{warning:'unknown model: '+String(name).slice(0,160)}:{})}
  }
  props(s){
    const co=s.mode==='coresident'||s!==this.main&&!s.mode
    return s.engine?.props??profile(this.config,s.id,co?'coresident':'solo')
  }
  status(s){
    const {engine,concurrency,context}=this.props(s)
    return {model:s.id,engine,concurrency,context,status:s.status,mode:s.mode??null,queue:s.queue.length,active:s.running.size,
      progress:s.status==='loading'?s.progress:s.engine?100:0,error:s.error}
  }
  list(){return [...this.states.values()].map(s=>this.status(s))}
  update(s,status=s.status){
    s.status=status
    this.notify(this.status(s))
  }
  async stop(s){
    if(s.running.size)throw Error('busy')
    if(s.engine)await s.engine.close()
    s.engine=null
    s.mode=null
    this.update(s,'stopped')
  }
  async load(s,mode){
    if(this.closed)throw Error('closed')
    if(s.engine&&s.mode===mode)return
    if(s.engine)await this.stop(s)
    // Re-read the next startup profile, keeping the live default until the
    // serialized model.control transaction commits it.
    const config=this.read()
    if(!Object.hasOwn(config.models,s.id))throw Error('unknown model')
    this.config.models[s.id]=config.models[s.id]
    s.mode=mode
    if(mode!=='swap')s.error=undefined
    s.progress=0
    this.update(s,'loading')
    let died=false
    try{
      const engine=await this.start(s.id,mode==='swap'?'solo':mode,()=>{
        died=true
        if(s.engine){
          s.engine=null
          s.error='engine_exit'
          this.update(s,'error')
          for(const job of s.running)job.cancel('engine')
        }
      })
      if(died)throw Error('exit')
      if(this.closed){await engine.close();throw Error('closed')}
      s.engine=engine
      s.idle=this.clock()
      this.update(s,'ready')
    }catch(error){
      s.error='startup'
      this.update(s,'error')
      throw error
    }
  }
  enqueue(body,accept,delta,finish){
    const {state:s,warning}=this.resolve(body.model)
    const controller=new AbortController()
    let done=false
    const job={body,controller,delta,finish:(result,error)=>{
      if(done)return
      done=true
      finish(result,error)
    },cancel:(code='cancelled')=>{
      if(done)return
      controller.abort()
      const pos=s.queue.indexOf(job)
      if(pos>=0)s.queue.splice(pos,1)
      job.finish(null,failure(code,code==='cancelled'?'생성 취소':'엔진 종료'))
      this.kick()
    }}
    const waiting=!s.engine||s.running.size>=this.props(s).concurrency||s.queue.length||
      s===this.main&&[...this.states.values()].some(other=>other!==s&&!other.engine&&other.queue.length)
    accept({accepted:true,model:s.id,loaded:!!s.engine,queue:waiting?s.queue.length+1:0,warning})
    s.queue.push(job)
    this.kick()
    return job
  }
  run(s){
    while(s.engine&&s.queue.length&&s.running.size<this.props(s).concurrency){
      const job=s.queue.shift()
      s.running.add(job)
      this.update(s,'ready')
      generate(s.engine,job.body,job.controller.signal,job.delta)
        .then(result=>job.finish(result),err=>job.finish(null,err.code==='context'?failure('context',err.message):failure()))
        .finally(()=>{
          s.running.delete(job)
          s.idle=this.clock()
          this.update(s)
          this.kick()
        })
    }
  }
  async reconcile(){
    const main=this.main
    const others=[...this.states.values()].filter(s=>s!==main)
    let resident=others.find(s=>s.engine)
    const next=others.find(s=>s.queue.length)
    if(resident&&!resident.running.size&&!resident.queue.length){
      const expired=this.clock()-resident.idle>=1000*this.config.models[resident.id].memory.idleReleaseSeconds
      if(expired||next||resident.mode==='swap'&&main.queue.length){
        await this.stop(resident)
        resident=null
        this.restore=true
      }
    }
    const target=resident??next
    if(target&&resident&&resident.mode==='swap'&&main.queue.length){
      // Finish a running batch before yielding to the waiting default model.
      if(resident.running.size)return
      await this.stop(resident)
      await this.load(main,'solo')
      this.run(main)
      return
    }
    if(target&&!resident){
      if(main.running.size)return // drain before changing memory limits
      await this.coexist(target)
    }else if(!target&&(main.queue.length||this.restore||main.mode==='coresident'&&main.engine)){
      if(main.running.size&&main.mode==='coresident')return
      this.restore=false
      if(!main.engine||main.mode!=='solo')await this.load(main,'solo')
    }else if(resident?.mode==='coresident'&&!main.engine&&main.queue.length){
      if(resident.running.size)return
      await this.load(main,'coresident')
    }
    if(this.closed)return
    if(target)this.run(target)
    this.run(main)
    for(const s of this.states.values()){
      const sleep=this.config.models[s.id]?.memory[s.mode==='coresident'?'coresident':'solo'].sleepIdleSeconds
      if(s.engine&&sleep&&!s.running.size&&s.status==='ready'&&this.clock()-s.idle>=sleep*1000)this.update(s,'sleeping')
    }
  }
  async coexist(target){
    const main=this.main
    try{
      await this.load(main,'coresident')
      await this.load(target,'coresident')
      if(!main.engine)throw Error('exit')
    }catch(error){
      target.error='coresident_failed'
      this.update(target,'error')
      if(this.closed||this.config.models[target.id].memory.fallback!=='swap')throw error
      await this.stop(main)
      await this.load(target,'swap')
    }
  }
  // One writer for engine lifecycle. Never hold the writer while streaming.
  kick(){
    if(this.closed)return
    if(this.busy){this.again=true;return}
    this.busy=true
    this.pending=this.reconcile().catch(()=>{
      for(const s of this.states.values())for(const j of s.queue.splice(0))j.finish(null,failure('startup'))
    }).finally(()=>{
      this.busy=false
      if(this.again){this.again=false;this.kick()}
    })
    return this.pending
  }
  async control({action,model}){
    if(this.busy||[...this.states.values()].some(s=>s.running.size||s.queue.length))throw Error('busy')
    this.busy=true
    const control=Promise.withResolvers()
    this.pending=control.promise
    try{
      if(action==='default'){
        const updated=this.read()
        if(model!==updated.default)throw Error('default')
        for(const row of this.states.values())if(row.engine)await this.stop(row)
        this.refresh()
      }
      const s=this.states.get(model??this.main.id)
      if(!s)throw Error('unknown')
      if(action==='stop'){
        await this.stop(s)
        if(s===this.main)this.restore=false
      }else if(action==='default'||action==='load'){
        if(s===this.main){
          const other=[...this.states.values()].find(r=>r!==s&&r.engine)
          if(other?.mode==='swap')await this.stop(other)
          if(!s.engine)await this.load(s,other?.engine?'coresident':'solo')
        }else if(!s.engine){
          for(const r of this.states.values())if(r!==this.main&&r.engine)await this.stop(r)
          await this.coexist(s)
        }
      }else throw Error('action')
      return this.status(s)
    }finally{
      control.resolve()
      this.busy=false
      if(this.again){this.again=false;this.kick()}
    }
  }
  async close(){
    this.closed=true
    await this.pending
    for(const s of this.states.values()){
      for(const j of [...s.queue,...s.running])j.cancel()
      await s.engine?.close()
    }
  }
}
