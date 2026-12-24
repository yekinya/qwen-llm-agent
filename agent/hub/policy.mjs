import {chmodSync,lstatSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {z} from 'zod'

export const appId=z.string().regex(/^[a-z][a-z0-9-]{0,48}$/)
const time=z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
const spoke=z.strictObject({
  enabled:z.boolean().optional(),
  sync_enabled:z.boolean().optional(),
  sync_interval_seconds:z.int().min(1).max(604800).nullable().optional(),
  watch:z.boolean().optional()
})
const report=z.strictObject({
  immediate:z.array(z.enum(['vip','needs_reply','deadline'])).max(3).optional(),
  quiet_hours:z.strictObject({start:time,end:time}).nullable().optional(),
  messenger:z.boolean().optional()
})
export const policySchema=z.strictObject({
  spokes:z.record(appId,spoke).optional(),
  report:report.optional()
})
const defaults={spokes:{},report:{immediate:['vip','needs_reply','deadline'],quiet_hours:{start:'22:00',end:'07:00'},messenger:false}}

export class Policy {
  constructor(dir){
    this.file=join(dir,'policy.json')
    this.value=defaults
    if(!lstatSync(this.file,{throwIfNoEntry:false}))this.update({})
    this.load()
  }
  load(){
    try{
      const st=lstatSync(this.file)
      if(!st.isFile() || st.uid!==process.getuid() || st.nlink!==1 || st.size>65536)throw Error()
      if(st.mode&0o077)chmodSync(this.file,0o600)
      const raw=policySchema.parse(JSON.parse(readFileSync(this.file,'utf8')))
      this.value={spokes:raw.spokes??{},report:{...defaults.report,...raw.report}}
      this.error=null
    }catch{
      // A partial edit must never turn on a paused app.
      this.error='정책 파일 확인 필요 · 자동 작업 보류'
    }
  }
  update(patch){
    const {spokes,report}=policySchema.parse(patch)
    const next={spokes:{...this.value.spokes},report:{...this.value.report,...report}}
    for(const [id,settings] of Object.entries(spokes??{})){
      next.spokes[id]={...next.spokes[id],...settings}
    }
    const text=JSON.stringify(next,null,2)+'\n'
    if(Buffer.byteLength(text)>65536)throw Error()
    const tmp=this.file+'.'+randomUUID()
    writeFileSync(tmp,text,{flag:'wx',mode:0o600})
    renameSync(tmp,this.file)
    this.value=next
    this.error=null
  }
  forApp({id,default_policy}){
    const p={...default_policy,...this.value.spokes[id]}
    return {...p,enabled:!this.error && p.enabled!==false && p.sync_enabled!==false}
  }
}
