import {createHash} from 'node:crypto'
import {request} from './ipc.mjs'

// life holds the encrypted inbox and owns the OS notification channel.
export function lifeClient(){
  const {QWEN_HUB_LIFE_SOCKET:path,QWEN_HUB_LIFE_TOKEN:token}=process.env
  delete process.env.QWEN_HUB_LIFE_TOKEN
  delete process.env.QWEN_HUB_LIFE_SOCKET
  if(path&&token)return data=>request({...data,op:'hub',token},path,12000)
}

export function quiet(time,range){
  if(!range)return false
  const {start,end}=range
  return start<=end?time>=start&&time<end:time>=start||time<end
}

function format(group,urgent){
  const apps=new Map(),details=[]
  for(const {app,id,fields:f} of group){
    apps.set(app,(apps.get(app)??0)+1)
    const labels=[(f.vip||f.is_vip)&&'VIP',f.important&&'중요',(f.needs_reply||f.reply_needed)&&'답장 필요',
      (f.deadline||f.due_at)&&'마감'].filter(Boolean)
    if(labels.length && details.length<40)details.push({
      source:app,title:String(f.subject||f.title||'활동 '+id).slice(0,150),
      value:labels.join('·'),summary:f.reason??''
    })
  }
  const title=[urgent?'업무 알림':'아침 업무 브리핑',...[...apps].map(([k,n])=>k+' '+n+'건'),
    ...details.slice(0,3).map(row=>[row.title,row.value,row.summary].filter(Boolean).join(' · '))].join(' / ').slice(0,700)
  return {title,details}
}

export class Reports {
  constructor(index,life,clock){
    Object.assign(this,{index,life,clock})
  }
  tick(policy,enabled){
    if(!this.life||this.running)return
    this.running=this.flush(policy,enabled).then(()=>{this.error=null},()=>{
      this.error='알림함 전달 보류'
    }).finally(()=>{this.running=null})
    return this.running
  }
  async flush(policy,enabled){
    const now=this.clock(),db=this.index.db
    if(!this.schedule||now>=this.refresh){
      this.schedule=await this.life({action:'clock'})
      this.refresh=now+60000
    }
    const {zone,morning}=this.schedule
    const stamp=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',
      hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(now)
    const [date,time]=stamp.split(' ')
    this.muted=quiet(time,policy.quiet_hours)
    if(this.muted)return
    const digest=time>=morning && this.index.get('morning')!==date
    // Avoid decoding the entire morning queue on every scheduler pass.
    const revision=db.prepare('SELECT total_changes()').pluck().get()
    const signature=JSON.stringify([policy,revision])
    if(!digest && this.scanned===signature && now<this.nextScan)return
    const urgent=[],regular=[]
    const wants=key=>policy.immediate.includes(key)
    for(const row of db.prepare(`SELECT a.app,a.id,a.fields_json original,p.fields_json FROM pending p
      JOIN activity a ON a.id=p.activity_id ORDER BY a.id`).iterate()){
      if(!enabled(row.app))continue
      const f=row.fields={...JSON.parse(row.original),...JSON.parse(row.fields_json)}
      const due=Date.parse(f.deadline??f.due_at)-now
      row.future=wants('deadline')&&due>86400000
      if((!f.briefed && ((wants('vip')&&(f.vip||f.is_vip))||(wants('needs_reply')&&(f.needs_reply||f.reply_needed))))||
        (wants('deadline')&&due>=0&&due<=86400000))urgent.push(row)
      else if(digest && !f.briefed)regular.push(row)
    }
    for(const group of [urgent,regular]){
      if(group.length===0)continue
      const key=createHash('sha256').update(JSON.stringify(group.map(x=>[x.id,x.fields_json]))).digest('hex')
      await this.life({action:'notify',key,...format(group,group===urgent)})
      db.transaction(()=>{
        // An insight arriving during delivery must not be acknowledged by mistake.
        const remove=db.prepare('DELETE FROM pending WHERE activity_id=? AND fields_json=?')
        const keep=db.prepare("UPDATE pending SET fields_json=json_set(fields_json,'$.briefed',1) WHERE activity_id=? AND fields_json=?")
        for(const row of group)(row.future?keep:remove).run(row.id,row.fields_json)
      })()
      if(policy.messenger)this.delivery=now
    }
    if(digest)this.index.set('morning',date)
    this.scanned=signature
    this.nextScan=now+60000
  }
}
