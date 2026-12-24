import {createHash} from 'node:crypto'

const hour=3600000
const allowed=tool=>tool?._meta?.['qwen/approval']==='none'
const online=s=>s?.options.enabled && s.ready
const hash=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex')

function addresses(value){
  if(Array.isArray(value))return value.flatMap(addresses)
  if(!value)return []
  if(typeof value==='object')return [{email:value.address??value.email,name:value.name}]
  if(typeof value!=='string')return []
  if(value.startsWith('[')){
    try{return addresses(JSON.parse(value))}catch{}
  }
  return (value.match(/(?:"(?:[^"\\]|\\.)*"|[^",;\r\n])+/g)??[]).map(raw=>{
    const part=raw.match(/^([^<>]*)<([^<>]+)>/)
    return {email:part?.[2]??raw,name:part?.[1].trim().replace(/^"|"$/g,'').replace(/\\"/g,'"')}
  })
}

export function harvest(rows){
  const entries=new Map()
  for(const {kind,fields:f={},at,ref} of rows){
    if(!['mail.received','mail.sent'].includes(kind))continue
    for(const key of ['from','to','cc','reply_to','replyTo']){
      for(const p of addresses(f[key])){
        const email=String(p.email??'').trim().toLowerCase()
        if(email.length>512||!/^[^@\s<>]+@[^@\s<>]+$/.test(email))continue
        const name=String(p.name||(key==='from'?f.from_name:'')||'').trim().slice(0,512)
        const id=JSON.stringify([ref,email])
        if(entries.has(id)&&!name)continue
        entries.set(id,{email,...(name?{name}:{}),source_ref:ref,direction:kind.slice(5),
          at:Number.isSafeInteger(f.date)&&f.date>=0?f.date:at})
      }
    }
  }
  return [...entries.values()]
}

// Workflows read unabridged changes, never FTS metadata. Independent cursors let
// one paused destination catch up without delaying windows or other replicas.
export class Flows {
  constructor({index,spokes,clock=Date.now,reports,policy},timers=globalThis){
    Object.assign(this,{index,spokes,clock,reports,policy,timers})
    this.alarms=new Map()
    this.refreshAt=0
  }
  async call(app,name,args={}){
    const s=this.spokes.get(app)
    if(this.closed||!online(s)||!allowed(s.tools.get(name)))throw Error('workflow unavailable')
    return s.call(name,args)
  }
  async intent({target,action,args={}},source,event){
    const s=this.spokes.get(target)
    if(action==='document_open'){
      if(source!=='mail'||target!=='documents'||typeof args?.path!=='string')return
      // A preview is a one-time UI gesture. Do not reopen old attachments
      // when replaying a cursor or let a missing app stall later intents.
      const age=this.clock()-Date.parse(event.at)
      if(!Number.isFinite(age)||age>120000)return
      const tool=s?.tools.get(action)
      if(online(s)&&tool){
        // A refusal (including a bad path) must not be routed to the OS.
        if(!allowed(tool)||tool._meta['qwen/workflow'])return
        await this.call(target,action,{path:args.path})
        return
      }
      await this.call('mail','window_show',{view:'attachments',id:'preview:'+event.ref})
      return
    }
    if(!s||!s.options.enabled)return
    if(!s.ready)throw Error('offline')
    const tool=s.tools.get(action)
    if(!allowed(tool)||tool._meta['qwen/workflow']||!['window_show','compose_open'].includes(action))return
    await this.call(target,action,args)
  }
  async copy(target,tool,since){
    let cursor
    do{
      const page=await this.call('contacts','directory_export',{since_seq:since,cursor,limit:100})
      const entries=target==='mail'?page.entries:page.entries.map(({id,name,birthday,emails})=>({id,name,birthday,emails}))
      await this.call(target,tool,{entries,removed:page.removed??[],reset:!since&&!cursor})
      cursor=page.next_cursor
    }while(cursor!=null)
  }
  async deliver(source,route,rows,prior){
    if(route==='harvest'){
      const entries=harvest(rows)
      for(let i=0;i<entries.length;i+=200)
        await this.call('contacts','harvest_addresses',{entries:entries.slice(i,i+200)})
    }else if(route==='directory'||route==='birthdays'){
      if(!prior||rows.some(e=>e.kind.startsWith('contact.')))
        await this.copy(route==='directory'?'mail':'calendar',route+'_sync',prior)
    }else for(const e of rows){
      const f=e.fields??{}
      if(route==='invite'&&e.kind==='mail.invite'&&f.ics){
        const source_ref=f.message_id??e.ref
        const result=await this.call('calendar','events_import_ics',{source_ref,ics:f.ics,method:f.method,
          recipient:f.recipient,sender:f.sender})
        if(result.event_ref)await this.call('mail','invite_status_set',{message_id:source_ref,
          event_ref:result.event_ref,status:result.status??'invited'})
      }else if(route==='ui'){
        if(e.kind==='intent.request')await this.intent(f,source,e)
        if(source==='calendar'&&e.kind==='invite.responded'){
          if(f.source_ref)await this.call('mail','invite_status_set',{message_id:f.source_ref,event_ref:e.ref,status:f.status})
          if(f.mail_draft)await this.intent({target:'mail',action:'compose_open',args:f.mail_draft})
        }
      }
    }
  }
  async drain(s,routes){
    const key=r=>'flows/'+s.id+'/'+r
    const position=this.index.position(s.id)
    const active=routes.filter(r=>position && position.seq!==this.index.get(key(r)))
    if(!active.length||position.seq<0)return
    const pages=new Map()
    for(const r of active){
      const previous=this.index.get(key(r))
      const cursor=previous>position.seq?undefined:previous
      if(!pages.has(cursor))pages.set(cursor,[])
      pages.get(cursor).push(r)
    }
    for(const [cursor,group] of pages){
      let page=await this.call(s.id,'changes_list',{cursor,limit:200})
      if(page.reset)page={...await this.call(s.id,'changes_list',{limit:200}),reset:true}
      const rows=page.changes??page.items
      if(s.id==='calendar'&&rows.some(row=>row.kind.startsWith('event.')))this.refreshAt=0
      const next=rows.at(-1)?.seq??page.next_cursor??position.seq
      for(const r of group){
        try{
          const prior=page.reset?0:cursor??0
          if(r==='ui'){
            // A later retry must not open an already acknowledged draft again.
            for(const row of rows){
              if(row.kind==='intent.request'||row.kind==='invite.responded'){
                await this.deliver(s.id,r,[row],prior)
                this.index.set(key(r),row.seq)
              }
            }
          }else await this.deliver(s.id,r,rows,prior)
          this.index.set(key(r),next)
          s.issues?.delete(key(r))
        }catch{s.issues?.set(key(r),'앱 사이 전달 보류')}
      }
    }
  }
  async schedule(){
    const cal=this.spokes.get('calendar')
    if(!cal?.options.enabled){this.clear();this.refreshAt=0;return}
    const now=this.clock()
    if(!online(cal)||!allowed(cal.tools.get('alarms_list'))||now<this.refreshAt)return
    const until=now+48*hour
    const {alarms}=await this.call('calendar','alarms_list',{from:new Date(now).toISOString(),to:new Date(until).toISOString()})
    if(this.closed)return
    const sent=this.index.get('flows/alarms')??{}
    // Rebuild future timers, preserving deliveries that are already due or retrying.
    for(const [key,job] of this.alarms){
      if(job.at<=now)continue
      this.timers.clearTimeout(job.timer)
      this.alarms.delete(key)
    }
    for(const alarm of alarms){
      const at=typeof alarm.at==='number'?alarm.at:Date.parse(alarm.at)
      if(!Number.isFinite(at)||at<now||at>until)continue
      const key=hash(['calendar',alarm.target??alarm.event_id,at])
      if(this.alarms.has(key)||sent[key])continue
      const job={at}
      const fire=async()=>{
        if(this.closed||!cal.options.enabled||this.alarms.get(key)!==job||job.sending)return
        job.sending=true
        try{
          if(!this.reports.life||this.policy?.error)throw Error()
          await this.reports.life({action:'notify',key,title:'일정 알림 · '+alarm.title,
            details:[{source:'calendar',title:alarm.title,value:'일정 알림',summary:alarm.body??''}]})
          if(this.closed)return
          if(this.policy?.value?.report?.messenger)this.reports.delivery=this.clock()
          const delivered=this.index.get('flows/alarms')??{}
          delivered[key]=at
          this.index.set('flows/alarms',Object.fromEntries(Object.entries(delivered).filter(([,stamp])=>stamp>=this.clock()-48*hour)))
          this.alarms.delete(key)
          cal.issues?.delete('alarm-delivery')
        }catch{
          job.sending=false
          if(!this.closed&&this.alarms.get(key)===job){
            cal.issues?.set('alarm-delivery','일정 알림 전달 재시도 예정')
            job.timer=this.timers.setTimeout(fire,30000)
          }
        }
      }
      this.alarms.set(key,job)
      job.timer=this.timers.setTimeout(fire,Math.max(0,at-this.clock()))
    }
    this.refreshAt=now+300000
  }
  clear(){
    for(const job of this.alarms.values())this.timers.clearTimeout(job.timer)
    this.alarms.clear()
  }
  async run(){
    for(const s of this.spokes.values()){
      if(!online(s)||!allowed(s.tools.get('changes_list')))continue
      const routes=['ui']
      if(s.id==='mail'&&this.spokes.has('contacts'))routes.push('harvest')
      if(s.id==='mail'&&this.spokes.has('calendar'))routes.push('invite')
      if(s.id==='contacts')routes.push('directory','birthdays')
      try{await this.drain(s,routes);s.issues?.delete('flows')}
      catch{s.issues?.set('flows','변경 전달 재시도 예정')}
    }
    const issues=this.spokes.get('calendar')?.issues
    try{await this.schedule();issues?.delete('alarms')}
    catch{issues?.set('alarms','알림 예약 보류')}
  }
  tick(){
    if(!this.closed)this.running??=this.run().finally(()=>{this.running=null})
    return this.running
  }
  close(){this.closed=true;this.clear();return this.running}
}

// The interactive CLI confirms the migration before requesting these calls.
export async function migrate(kind,call){
  if(!['contacts','calendar'].includes(kind))throw Error('이전 대상 확인 필요')
  let cursor,imported=0,reconnect=0
  do{
    const page=await call('mail','legacy_export',{kind,cursor})
    const result=await call(kind,kind==='contacts'?'contacts_import':'events_import',{legacy:page.legacy})
    imported+=result.imported
    reconnect=page.reconnect
    if(page.next_cursor!=null&&page.next_cursor===cursor)throw Error('이전 커서 오류')
    cursor=page.next_cursor
  }while(cursor!=null)
  return {imported,reconnect}
}
