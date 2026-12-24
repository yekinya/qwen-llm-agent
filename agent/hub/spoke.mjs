import {existsSync,readdirSync,readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {ResourceUpdatedNotificationSchema} from '@modelcontextprotocol/sdk/types.js'
import {appId} from './policy.mjs'
import {prefix} from './view.mjs'

const contract='qwen-spoke/1'
const leaseSeconds=1800
const minute=60000
const read=path=>JSON.parse(readFileSync(path,'utf8'))
const mismatch='계약 버전 또는 식별자 불일치'
export function discover(root,known){
  const apps=[]
  for(const folder of readdirSync(root,{withFileTypes:true})){
    const id=folder.name,dir=resolve(root,id)
    if(!folder.isDirectory()||known?.has(id)||!appId.safeParse(id).success)continue
    const files=['.claude-plugin/plugin.json','hub.json'].map(f=>join(dir,f))
    if(!files.every(f=>existsSync(f)))continue
    try{
      const [plugin,manifest]=files.map(read)
      if(manifest.id!==id || manifest.contract!==contract){apps.push({id,error:mismatch});continue}
      const s=manifest.server
      if(!plugin.name || !s?.command || (s.type && s.type!=='stdio') ||
        (s.env!==undefined && (!s.env || typeof s.env!=='object' || Array.isArray(s.env))))throw Error()
      const expand=x=>x.replaceAll('${CLAUDE_PLUGIN_ROOT}',()=>dir).replaceAll('${QWEN4_NODE}',()=>process.execPath)
      const env={CLAUDE_PLUGIN_ROOT:dir}
      for(const k of ['DISPLAY','WAYLAND_DISPLAY','XAUTHORITY','XDG_RUNTIME_DIR','DBUS_SESSION_BUS_ADDRESS']){
        if(process.env[k])env[k]=process.env[k]
      }
      for(const [k,v] of Object.entries(s.env??{}))env[k]=expand(v)
      // The MCP SDK does not inherit custom environment variables by default.
      if(process.env.QWEN_SPOKE_PROFILE==='test')env.QWEN_SPOKE_PROFILE='test'
      if(process.env.MAIL_PROFILE==='test' && ['mail','contacts','calendar'].includes(id))env.MAIL_PROFILE='test'
      apps.push({id,default_policy:manifest.default_policy,dir,
        prefix:prefix+id+'__',
        stdio:{cwd:dir,command:s.command==='node'?process.execPath:expand(s.command),
          args:(s.args??[]).map(expand),env,stderr:'ignore'}})
    }catch{apps.push({id,error:'매니페스트 확인 필요'})}
  }
  return apps
}

function interval(settings,policy){
  const seconds=policy.sync_interval_seconds??settings.sync_interval_seconds??settings.check_interval_seconds
  const minutes=settings.check_interval_minutes??settings.sync_interval_minutes??settings.check_interval??settings.checkInterval
  if(seconds==null && (minutes==='manual'||minutes==='수동'))return 0
  const n=Number(seconds??Number(minutes)*60)
  return Number.isFinite(n)&&n>=0?n*1000:300000
}

export class Spoke {
  constructor(manifest,index,policy,clock){
    Object.assign(this,{manifest,index,policy,clock,id:manifest.id})
    this.uri='spoke://'+this.id+'/changes'
    this.error=manifest.error
    this.blocked=!!this.error
    this.tools=new Map()
    this.nextTry=0
    this.failures=0
    this.lastSync=index.get('sync/'+this.id)
    this.syncResult=index.get('result/'+this.id)
    this.issues=new Map()
  }
  get options(){return this.policy.forApp(this.manifest)}
  status(){
    return {id:this.id,enabled:this.options.enabled,connected:!!this.ready,capabilities:this.capabilities??[],
      last_sync:this.lastSync??null,lease_until:this.lease?new Date(this.lease.until).toISOString():null,
      last_completed:this.syncResult?.completed??null,
      sync_interval_seconds:this.period==null?null:this.period/1000,
      error:this.error??([...this.issues.values(),this.syncResult?.error].filter(Boolean).join(' · ')||null)}
  }
  readable(tool){
    return tool?.annotations?.readOnlyHint===true && !tool.annotations.destructiveHint &&
      tool._meta?.['qwen/approval']==='none' && /^[\w-]+$/.test(tool.name)
  }
  // The CLI and the scoped document assistant check approval before invoke. Keep the complete
  // MCP result (including isError and _meta) until the CLI privacy boundary.
  async invoke(name,args={},approved=false){
    if(this.closed||!this.options.enabled||!this.client)throw Error('offline')
    const approval=this.tools.get(name)?._meta?.['qwen/approval']
    if(approval!=='none' && !(approved===true && ['owner','owner-each','session'].includes(approval)))throw Error('approval')
    return this.client.callTool({name,arguments:args},undefined,{timeout:30000})
  }
  async call(name,args={}){
    const response=await this.invoke(name,args)
    if(response.isError)throw Error('call')
    const text=response.content?.find(x=>x.type==='text')?.text
    const data=response.structuredContent??(text?JSON.parse(text):{})
    if(data?.error||data?.ok===false)throw Error('call')
    return data
  }
  async connect(){
    const client=this.client=new Client({name:'qwen-hub',version:'1.0.0'})
    client.onclose=()=>{
      if(this.client===client){
        this.client=null
        this.ready=false
        this.disconnected('연결 끊김')
      }
    }
    client.setNotificationHandler(ResourceUpdatedNotificationSchema,({params})=>{
      if(params.uri!==this.uri || this.closed || this.client!==client)return
      this.dirty=true
      if(this.ready)this.tick()
    })
    await client.connect(new StdioClientTransport(this.manifest.stdio),{timeout:15000})
    const catalog=new Map(),seen=new Set()
    let cursor
    do{
      if(seen.has(cursor))throw Error('tools/list')
      seen.add(cursor)
      const page=await client.listTools({cursor})
      for(const t of page.tools)catalog.set(t.name,t)
      cursor=page.nextCursor
    }while(cursor!=null)
    this.tools=catalog
    const info=await this.call('spoke_info')
    if(info.id!==this.id||info.contract!==contract){
      this.blocked=true
      this.error=mismatch
      await this.disconnect()
      return
    }
    if(!Array.isArray(info.capabilities)||!info.capabilities.every(c=>typeof c==='string')||
       !info.settings_schema||typeof info.settings_schema!=='object')throw Error('spoke_info')
    this.capabilities=info.capabilities
    this.schema=info.settings_schema
    // In-process watchers die with their stdio connection, unlike a separate GUI engine.
    if(info.watch_lifetime==='connection'){
      this.lease=null
      this.watchRetry=0
      this.syncedAt=null
    }
    this.settingsDue=0
    this.pollDue=0
    this.dirty=true
    if(this.capabilities.includes('changes')&&client.getServerCapabilities()?.resources?.subscribe){
      // Polling also works with servers that do not support subscriptions.
      await client.subscribeResource({uri:this.uri}, {timeout:5000}).catch(()=>{})
    }
    if(this.closed||!this.client)throw Error('closed')
    this.ready=true
  }
  disconnected(reason){
    if(!this.closed && !this.blocked){
      this.error=reason
      this.nextTry=this.clock()+Math.min(60000,1000*2**Math.min(6,this.failures++))
    }
  }
  async disconnect(){
    const c=this.client
    this.client=null
    this.ready=false
    this.tools.clear()
    await c?.close().catch(()=>{})
  }
  async pause(){
    this.settings=null
    this.syncedAt=null
    this.issues.clear()
    this.nextTry=0
    if(!this.blocked)this.error=null
    await this.disconnect()
  }
  async changes(){
    let restarted=false
    for(let page=0;page<20;page++){
      const cursor=this.index.position(this.id)?.cursor
      const data=await this.call('changes_list',{...(cursor==null?{}:{cursor}),limit:200})
      if(this.closed||!this.options.enabled)return
      if(data.reset){
        if(restarted)throw Error('reset')
        this.index.reset(this.id)
        restarted=true
        continue
      }
      const rows=data.changes??data.items
      if(!Array.isArray(rows))throw Error('changes')
      const next=data.next_cursor??data.nextCursor??data.cursor??rows.at(-1)?.seq??cursor
      if(!rows.length && next===cursor)return
      if(rows.length && next===cursor)throw Error('cursor')
      let seq=this.index.position(this.id)?.seq??-1
      const metadata=rows.map(e=>e.kind?.startsWith('assistant.')?{...e,fields:{}}:e)
      this.index.apply(this.id,metadata,next,this.clock())
      for(const event of rows){
        if(event.seq<=seq)continue
        seq=event.seq
        if(event.kind.startsWith('assistant.'))this.assistant?.accept(this,event)
        if(event.kind==='sync.finished')this.syncResult={completed:new Date(event.at).toISOString()}
        else if(event.kind==='sync.failed')this.syncResult={...this.syncResult,error:'동기화 실패'}
        else continue
        this.index.set('result/'+this.id,this.syncResult)
      }
      if(!(data.has_more??data.hasMore??data.more??(rows.length>=200)))return
    }
    this.dirty=true
  }
  async attempt(key,task){
    try{
      await task()
      this.issues.delete(key)
    }catch(error){
      if(!this.client)throw error
      this.issues.set(key,key+(error.message==='approval'?' 승인 필요':' 실패'))
    }
  }
  async watch(now,options){
    if(options.watch===false||!this.period){
      if(this.lease)await this.call('watch_stop',{id:this.lease.id})
      this.lease=null
      return
    }
    if(!this.lease||this.lease.until<=now){
      const result=await this.call('watch_start',{lease_seconds:leaseSeconds})
      const id=result.id??result.lease_id
      if(id==null)throw Error('lease')
      this.lease={id,until:now+leaseSeconds*1000}
    }else if(now>=this.lease.until-5*minute){
      const {id}=this.lease
      const result=await this.call('watch_renew',{id})
      this.lease={id:result.id??id,until:now+leaseSeconds*1000}
    }
  }
  async run(){
    if(this.blocked||this.closed||this.clock()<this.nextTry)return
    try{
      if(!this.ready)await this.connect()
      if(!this.ready)return
      const now=this.clock()
      if(now>=this.settingsDue){
        this.settingsDue=now+minute
        await this.attempt('설정 조회',async()=>{
          const result=await this.call('settings_get')
          this.settings=result.settings??result
        })
      }
      // One unsupported operation must not prevent cursor recovery or renewal.
      if(this.settings){
        const options=this.options
        this.period=interval({sync_interval_minutes:this.schema.properties?.sync_interval_minutes?.default,
          ...this.settings},options)
        if(this.capabilities.includes('sync') && this.period && (this.syncedAt==null||now-this.syncedAt>=this.period)){
          this.syncedAt=now
          await this.attempt('동기화 요청',async()=>{
            await this.call('sync_run')
            this.lastSync=new Date(now).toISOString()
            this.index.set('sync/'+this.id,this.lastSync)
          })
        }
        if(this.capabilities.includes('watch')&&now>=(this.watchRetry??0)){
          this.watchRetry=now+minute
          await this.attempt('감시',async()=>{
            await this.watch(now,options)
            this.watchRetry=0
          })
        }
      }
      if(this.capabilities.includes('changes')&&(this.dirty||now>=this.pollDue)){
        this.dirty=false
        await this.changes()
        this.pollDue=now+minute
      }
      if(!this.client)return
      this.failures=0
      this.error=null
    }catch(error){
      await this.disconnect()
      this.disconnected(error.message==='approval'?'오너 승인 필요':'연결 또는 작업 실패 · 재시도 예정')
    }
  }
  tick(){
    if(!this.options.enabled)return this.pause()
    if(!this.running)this.running=this.run().finally(()=>{
      this.running=null
      if(this.dirty&&this.ready&&this.capabilities.includes('changes')&&!this.closed)queueMicrotask(()=>this.tick())
    })
    return this.running
  }
  async close(){
    this.closed=true
    // Do not renew or send another command during shutdown. The engine owns expiry.
    await this.disconnect()
    await this.running
  }
}
