import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { lstat, readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { createConnection } from 'node:net'
import { createInterface } from 'node:readline'
import { setTimeout as pause } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'

let require = createRequire(import.meta.url)
try { require.resolve('@modelcontextprotocol/sdk/server/index.js') }
catch { require = createRequire(new URL('../openclaude/package.json', import.meta.url)) }
export const sdk = path => import(pathToFileURL(require.resolve('@modelcontextprotocol/sdk/' + path)))
const { Server } = await sdk('server/index.js')
const { StdioServerTransport } = await sdk('server/stdio.js')
const types = await sdk('types.js')
const Ajv = require('ajv')
const ajv = new Ajv()
export const obj = (properties = {}, required = []) => ({type:'object', properties, required, additionalProperties:false})
export const str = (maxLength = 1024) => ({type:'string',minLength:1,maxLength,pattern:'^[^\\x00\\r\\n]+$'})
export const integer = (minimum, maximum) => ({type:'integer',minimum,maximum})
export const bool = {type:'boolean'}
export const list = (items, minItems=1, maxItems=100) => ({type:'array',items,minItems,maxItems,uniqueItems:true})
export const id = str(2048), ids = list(id), limit = integer(1,500)
export const date = {anyOf:[integer(0,Number.MAX_SAFE_INTEGER),{type:'string',pattern:'^\\d{4}-\\d{2}-\\d{2}(T[0-9:.+-]+Z?)?$'}]}
export const cursor = {anyOf:[integer(0,Number.MAX_SAFE_INTEGER),{type:'string',pattern:'^[0-9]{1,15}$'}]}

export const text=(maxLength=8192)=>({type:'string',maxLength})
export const directoryEntry=obj({
  id,name:text(),emails:list(text(512),0,500),vip:bool,photo_hash:{type:['string','null']},
  birthday:{type:['string','null']},harvested:bool
},['id','name','emails'])
export const replica=obj({entries:{type:'array',items:directoryEntry,maxItems:500},
  removed:list(id,0,500),reset:bool},['entries'])
export const legacy=obj({legacy:obj({rows:{type:'array',items:{type:'object'},maxItems:200},
  table:id,done:bool},['rows','table','done'])},['legacy'])
export const davSettings=minutes=>({...obj({
  sync_interval_minutes:{default:minutes,enum:['manual',1,5,15,30,60]}
}),minProperties:1})
export const common=(settings,views)=>[
  ['spoke_info','앱 엔진 계약과 설정 스키마'],
  ['spoke_health','엔진, 계정별 연결 오류와 마지막 동기화 상태'],
  ['settings_get','허브 동기화 주기와 앱 설정'],
  ['settings_set','동기화 설정 변경',settings,'owner'],
  ['sync_run','한 번 동기화. scope는 계정 ID 또는 목록',obj({scope:{anyOf:[id,ids]}}),'none'],
  ['watch_start','실시간 수신 임대 시작',obj({lease_seconds:integer(1,86400)},['lease_seconds']),'none'],
  ['watch_renew','실시간 수신 임대 갱신',obj({id},['id']),'none'],
  ['watch_stop','실시간 수신 임대 종료',obj({id},['id']),'none'],
  ['changes_list','커서 이후의 변경과 다음 커서. reset이면 전체 재색인',obj({cursor,limit})],
  ['window_show','앱 창 열기',obj({view:{enum:views},id:text(64000)}),'none'],
]
const workflow=new Set(['harvest_addresses','events_import_ics','birthdays_sync','directory_sync','invite_status_set'])
export function spoke(app,title,settings,specs) {
const uri='spoke://'+app+'/changes'
const sensitive = {'qwen/sensitive':true}
const tools = specs.map(([name,description,inputSchema=obj(),approval])=>({
  name,description,
  // Shared assistant transport. Progress is a single line, separate from the app's delta and actions.
  inputSchema:name==='assistant_reply'
    ? {...inputSchema,properties:{...inputSchema.properties,status:str(120)}} : inputSchema,
  annotations:{readOnlyHint:!approval||name==='legacy_export',destructiveHint:name==='messages_trash'||name.endsWith('_delete'),
    idempotentHint:!approval || workflow.has(name) || ['legacy_export','vip_set','groups_member_set','settings_set','messages_flag','messages_mark_read','window_show'].includes(name),
    openWorldHint:!!approval},
  _meta:{'qwen/approval':approval || 'none',...sensitive,...(workflow.has(name)?{'qwen/workflow':true}:{})}
}))
const validators = new Map(tools.map(t=>[t.name,ajv.compile(t.inputSchema)]))

const mac = process.platform==='darwin'
const base = mac ? join(homedir(),'Library/Application Support') : process.env.XDG_DATA_HOME || join(homedir(),'.local/share')
const test = process.env.QWEN_SPOKE_PROFILE==='test' || process.env.MAIL_PROFILE==='test'
const data=join(base,'com.qwen.local'+app+(test?'.test':''))
const bundle={mail:'Mailbox',contacts:'Contacts',calendar:'Calendar'}[app]
const bin=fileURLToPath(new URL('../plugins/mail/.local/'+(mac ? bundle+(test?'Test':'')+'.app/Contents/MacOS/velo' : bundle.toLowerCase()),import.meta.url))
async function verify(path, kind) {
  const st = await lstat(path)
  if (!st[kind]() || st.uid!==process.getuid() ||
      (kind==='isDirectory' ? (st.mode & 0o022) : st.nlink!==1 || (st.mode & 0o777)!==0o600))
    throw Error('앱 엔진 경로 권한을 확인하세요.')
}

// A lost response is never replayed. A later call may establish a fresh session.
class Engine {
  constructor({dir=data,timeout=20000,dial=createConnection,launch=()=>{
    if(test && !mac)throw Error('테스트 번들은 macOS에서만 실행할 수 있습니다.')
    const child=spawn(bin,['--engine'],{detached:true,stdio:'ignore'})
    child.on('error',()=>{})
    child.unref()
  }}={}) { Object.assign(this,{dir,timeout,dial,launch}) }
  pending=new Map()
  async connect(){
    if (!this.connection) this.connection=this.start().catch(err=>{this.connection=null;throw err})
    return this.connection
  }
  async start(){
    const deadline=Date.now()+this.timeout
    let launched=false
    do {
      try {
        const sock=join(this.dir,'engine.sock'), auth=join(this.dir,'engine.token')
        await verify(this.dir,'isDirectory')
        await verify(sock,'isSocket')
        await verify(auth,'isFile')
        const token=await readFile(auth,'utf8')
        if (!/^[0-9a-f]{64}$/.test(token)) throw Error('앱 엔진 인증 오류')
        return await this.open(sock,token,Math.max(1,deadline-Date.now()))
      } catch(e) {
        if (!['ENOENT','ECONNREFUSED'].includes(e.code)) throw e
        if (!launched) { this.launch(); launched=true }
        await pause(Math.min(100,Math.max(1,deadline-Date.now())))
      }
    } while(Date.now()<deadline)
    throw Error('앱 엔진 시작 시간 초과')
  }
  open(path,token,ms){
    return new Promise((resolve,reject)=>{
      const socket=this.dial(path,()=>socket.write(token+'\n'))
      const timeout=setTimeout(()=>socket.destroy(Error('앱 엔진 인증 시간 초과')),ms)
      const lines=createInterface({input:socket})
      // readline re-emits socket errors. A stale socket left by a crashed
      // engine must be retried (start()), not crash this server.
      lines.on('error',()=>{})
      socket.on('error',reject)
      lines.on('line',line=>{
        let msg
        try {msg=JSON.parse(line)} catch {socket.destroy();return}
        if (msg.ready) { clearTimeout(timeout); this.socket=socket; resolve(socket) }
        else if (msg.changed) this.updated?.()
        else this.pending.get(msg.id)?.resolve(msg)
      })
      socket.once('close',()=>{
        clearTimeout(timeout)
        const error=Error('앱 엔진 연결이 끊겼습니다.')
        reject(error)
        if (socket!==this.socket) return
        this.connection=null
        for(const p of this.pending.values()) p.reject(error)
        this.socket=null
      })
    })
  }
  async call(name,args){
    const socket=await this.connect()
    const id=randomUUID()
    try {
      return await new Promise((resolve,reject)=>{
        this.pending.set(id,{resolve,reject})
        socket.write(JSON.stringify({id,name,args})+'\n',err=>{if(err)reject(err)})
      })
    } finally { this.pending.delete(id) }
  }
  close(){this.socket?.destroy()}
}

function createServer(engine=new Engine()){
  const server=new Server({name:app,version:'1.0.0'},{capabilities:{tools:{},resources:{subscribe:true}}})
  const handle=(schema,fn)=>server.setRequestHandler(schema,r=>fn(r.params))
  handle(types.ListToolsRequestSchema,()=>({tools}))
  async function run(name,args){
    const check=validators.get(name)
    if (workflow.has(name) && server.getClientVersion()?.name!=='qwen-hub') throw Error('허브 워크플로 전용 도구입니다.')
    if (!check?.(args)) throw Error('도구 이름과 입력값을 확인하세요.')
    if (name==='messages_search' && [args.since,args.until].some(value=>
      typeof value==='string' && (!Number.isFinite(Date.parse(value)) ||
        new Date(Date.parse(value.slice(0,10))).toISOString().slice(0,10)!==value.slice(0,10))))
      throw Error('검색 날짜를 확인하세요.')
    const reply=await engine.call(name,args)
    if(reply.error || !reply.result || typeof reply.result!=='object') throw Error(reply.error || '앱 엔진 응답 오류')
    if(name==='spoke_info') return {...reply.result,settings_schema:settings}
    return reply.result
  }
  handle(types.CallToolRequestSchema,async params=>{
    try {
      const result=await run(params.name,params.arguments??{})
      return {content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result,_meta:sensitive}
    } catch(e) {
      const reason=e.code?'앱 엔진을 연결하지 못했습니다.':e.message
      return {isError:true,content:[{type:'text',text:reason}],_meta:sensitive}
    }
  })
  handle(types.ListResourcesRequestSchema,()=>({resources:[{uri,name:title+' 변경',mimeType:'application/json',_meta:sensitive}]}))
  function checkUri(params){if(params.uri!==uri) throw Error('알 수 없는 리소스입니다.')}
  handle(types.ReadResourceRequestSchema,async params=>{
    checkUri(params)
    return {_meta:sensitive,contents:[{uri,mimeType:'application/json',text:JSON.stringify(await run('changes_list',{})),_meta:sensitive}]}
  })
  handle(types.SubscribeRequestSchema,async params=>{
    checkUri(params)
    engine.updated=()=>void server.sendResourceUpdated({uri}).catch(()=>{})
    await engine.connect()
    return {}
  })
  handle(types.UnsubscribeRequestSchema,params=>{checkUri(params);engine.updated=null;return {}})
  server.onclose=()=>engine.close()
  return server
}
return {tools,uri,Engine,createServer}
}
export async function serve(url,createServer){
  if(!process.argv[1] || resolve(process.argv[1])!==fileURLToPath(url))return
  const server=createServer()
  await server.connect(new StdioServerTransport())
  process.stdin.once('end',()=>void server.close())
}
