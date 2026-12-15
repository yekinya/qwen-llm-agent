/** Owner notices run on the UI clock, not in the model or a tool's await chain.
 * Store labels and counters only. A status refresh is never evidence of work. */
type Step = {job:string; label:string; since:number; changed:number; bytes?:number}
type Snapshot = {waiting?:boolean; workers?:number; done?:number; total?:number; issues?:number; files?:number}
export type OwnerUpdate = {at:number; text:string; stalled:boolean}
const minute=60_000
const duration=(ms:number)=>{
  const s=Math.max(0,Math.floor(ms/1000))
  return (s>=3600?Math.floor(s/3600)+'시간 ':'')+(s>=60?Math.floor(s/60)%60+'분 ':'')+s%60+'초'
}
const toolLabel=(name:string)=>{
  if(name.startsWith('mcp__'))return 'MCP'
  return /^[a-zA-Z][a-zA-Z0-9_]{0,35}$/.test(name)?name:'도구'
}

export class OwnerProgress {
  private start=0
  private due=Infinity
  private changed=0
  private finished=0
  private errors=0
  private last=''
  private resumed=0
  private paused=false
  private readonly active=new Map<string,Step>()
  private readonly listeners=new Set<(notice:OwnerUpdate)=>void>()
  subscribe(listener:(notice:OwnerUpdate)=>void) {
    this.listeners.add(listener)
    return ()=>{this.listeners.delete(listener)}
  }
  begin(now=Date.now()){
    this.active.clear()
    this.start=this.changed=now
    this.resumed=now
    this.paused=false
    this.due=now+5*minute
    this.finished=this.errors=0
    this.last=''
  }
  stop(job:string){
    if(job==='main'){
      this.due=Infinity
      this.active.clear()
    }else{
      for(const [key,s] of this.active)if(s.job===job)this.active.delete(key)
    }
  }
  phase(job:string,label:string,now=Date.now()){
    if(!Number.isFinite(this.due))return
    this.active.set('phase:'+job,{job,label,since:now,changed:now})
    this.changed=now
  }
  modelDelta(job:string,now=Date.now()){
    const step=this.active.get('phase:'+job)
    if(!step || !step.label.startsWith('모델'))return
    step.label='모델 응답 수신 중'
    this.changed=step.changed=now
  }
  shellBytes(job:string,id:string,bytes:number,now=Date.now()){
    const step=this.active.get('call:'+job+':'+id)
    if(!step || !Number.isFinite(bytes) || bytes<=(step.bytes??0))return
    step.bytes=bytes
    this.changed=step.changed=now
  }
  tool(job:string,id:string,name:string,now=Date.now()){
    if(!Number.isFinite(this.due))return
    this.active.delete('phase:'+job)
    const key='call:'+job+':'+id
    const step={job,label:toolLabel(name),since:now,changed:now}
    this.active.set(key,step)
    this.changed=now
    // Ignore late results from an earlier turn, including an identical call ID.
    return (ok?:boolean,at=Date.now())=>{
      if(this.active.get(key)!==step)return
      this.active.delete(key)
      this.changed=at
      if(ok===undefined)return
      this.finished++
      if(!ok)this.errors++
      this.last=step.label+(ok?' 성공':' 실패')
    }
  }
  snapshot(waiting=false,now=Date.now(),select?:(key:string,changed:number)=>boolean){
    if(this.paused&&!waiting)this.resumed=this.changed=now
    this.paused=waiting
    const calls=[...this.active].filter(([,step])=>!['Agent','PlanWork'].includes(step.label))
    calls.sort((a,b)=>a[1].changed-b[1].changed)
    const selected=select&&calls.find(([k,s])=>select(k,Math.max(this.resumed,s.changed)))
    const [key,step]=selected??calls[0]??[]
    return {waiting,key:key??'main',changed:Math.max(this.resumed,step?.changed??this.changed),
      job:step?.job??'main',label:step?.label??'다음 작업 대기'}
  }
  notice(text:string,stalled:boolean){
    const update={at:Date.now(),text,stalled}
    if(process.env.QWEN4_PROGRESS_STDERR==='1')process.stderr.write(text+'\n')
    for(const send of this.listeners)try{send(update)}catch{}
  }
  tick(info:Snapshot,now=Date.now()):OwnerUpdate|undefined{
    if(now<this.due)return
    // Keep the cadence after sleep without replaying missed notifications.
    this.due+=minute*(1+Math.floor((now-this.due)/minute))
    const observed=this.snapshot(Boolean(info.waiting),now)
    const idle=now-observed.changed
    const stalled=!info.waiting && idle>=5*minute
    const steps=[...this.active.values()]
    // Prefer live work over a coordinator waiting for its workers. When
    // everything is quiet, report the longest outstanding operation.
    const current=(stalled?this.active.get(observed.key):undefined)??
      steps.filter(s=>s.label!=='Agent'&&s.label!=='PlanWork').sort((a,b)=>b.changed-a.changed)[0]??steps[0]
    const label=stalled && current?.label==='모델 응답 수신 중'?'모델 추가 응답 대기':current?.label
    const stage=info.waiting?'사용자 승인·응답 대기':current?
      (current.job==='main'?'':'하위 작업 ')+label+' '+duration(now-current.since)+
        (current.bytes?' · 출력 '+current.bytes+'바이트':''):'다음 작업 대기'
    const text=[
      '진행 보고 '+duration(now-this.start),
      stalled?'정체 의심 · '+duration(idle)+' 동안 새 출력·결과 없음':null,stage,
      info.total?'계획 '+(info.done??0)+'/'+info.total:null,
      info.workers?'하위 작업 '+info.workers+'건 진행':null,
      '도구 결과 '+this.finished+'건'+(this.errors?' (실패 '+this.errors+'건)':''),
      this.last?'최근 '+this.last:null,info.files?'변경 '+info.files+'개':null,
      info.issues?'미해결 '+info.issues+'건':null,
      stalled?'장시간 실행 중일 수 있음 · /threads로 확인':null,
    ].filter(Boolean).join(' · ')
    const update={at:now,text,stalled}
    for(const send of this.listeners){
      try { send(update) } catch { /* A detached view cannot interrupt execution. */ }
    }
    return update
  }
}

export const ownerProgress=new OwnerProgress()
