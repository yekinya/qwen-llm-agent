import {randomUUID} from 'node:crypto'
import {chmodSync,lstatSync,mkdirSync} from 'node:fs'
import {homedir} from 'node:os'
import {basename,join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {Sessions} from './sessions.mjs'
import {dataDir,listenPanels} from './panel.mjs'
import {observe} from './watch.mjs'
import {launchWindow} from '../src/open.mjs'
import {documentOf,versions} from '../src/versions.mjs'
import {digest,read,requireThat as check} from '../src/workspace.mjs'
import {catalog,list,openTarget,project,readDocument,watchTarget} from './files.mjs'

const base=process.platform==='darwin'?join(homedir(),'Library/Application Support'):
  process.env.XDG_DATA_HOME||join(homedir(),'.local/share')
const suffix=process.env.QWEN_SPOKE_PROFILE==='test'?'.test':''
const iso=()=>new Date().toISOString()
const missing='문서 ID와 등록된 작업 폴더를 확인하세요.'

function store(dir){
  mkdirSync(dir,{recursive:true,mode:0o700})
  const st=lstatSync(dir)
  check(st.isDirectory()&&st.uid===process.getuid()&&!(st.mode&0o077),'문서 저장소 권한을 확인하세요.')
  const file=join(dir,'feed.db'),prev=lstatSync(file,{throwIfNoEntry:false})
  if(prev)check(prev.isFile()&&prev.uid===process.getuid()&&prev.nlink===1,'문서 저장소를 확인하세요.')
  const db=new DatabaseSync(file)
  chmodSync(file,0o600)
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects(root TEXT PRIMARY KEY, identity TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS changes(
      seq INTEGER PRIMARY KEY AUTOINCREMENT, tag TEXT UNIQUE, at TEXT, kind TEXT, ref TEXT, fields TEXT);
  `)
  return db
}

export class Engine {
  watchers=new Map()
  errors=new Set()
  constructor({dir=dataDir,
    preview=join(base,'com.qwen.localmail'+suffix,'preview'),launch=launchWindow}={}){
    this.dir=dir
    this.sessions=new Sessions(this)
    this.requests=new Map()
    this.db=store(dir)
    this.preview=preview
    this.launch=launch
    this.insert=this.db.prepare('INSERT INTO changes(tag,at,kind,ref,fields) VALUES(?,?,?,?,?)')
    this.known=this.db.prepare('SELECT 1 FROM changes WHERE tag=?')
  }
  roots(scope){
    const roots=[]
    for(const {root,identity} of this.db.prepare('SELECT * FROM projects').all()){
      if(scope&&scope!=='all'&&scope!==root&&scope!==basename(root))continue
      try{if(project(root).identity===identity)roots.push(root)}catch{} // removed, disabled or no longer writable
    }
    return roots
  }
  entries(workspace){
    const entries=[]
    for(const root of this.roots(workspace)){
      try{entries.push(...catalog(root))}
      catch{this.errors.add(root)}
    }
    return entries.sort((a,b)=>Date.parse(b.updated)-Date.parse(a.updated))
  }
  // A library rewrite can contain several saves. Track immutable version
  // positions, not mtimes. The same positions survive overlap and restart.
  append(kind,ref,at,fields,tag=null){
    if(tag&&this.known.get(tag))return false
    this.insert.run(tag,at,kind,ref,JSON.stringify(fields))
    return true
  }
  scan(root){
    const rows=catalog(root)
    let changed=false
    this.db.exec('BEGIN IMMEDIATE')
    try{
      for(const {doc,fields,created,updated} of rows){
        const {id}=fields
        const initial=doc.versions[0]
        const first=initial?.action==='create'||initial?.n===0
        changed=this.append('document.created',id,created,{...fields,version:first?initial.n:0},id)||changed
        for(const [i,v] of doc.versions.entries()){
          if(!i&&first)continue
          changed=this.append('document.version',id,v.at??updated,{...fields,version:v.n??null},
            id+'/'+i+'/'+v.at)||changed
        }
      }
      this.db.exec('COMMIT')
    }catch(e){this.db.exec('ROLLBACK');throw e}
    this.errors.delete(root)
    return changed
  }
  sync({scope}){
    if(scope&&typeof scope==='object'){
      const {root,identity}=project(scope.workspace,scope.channel)
      this.db.prepare('INSERT OR REPLACE INTO projects VALUES(?,?)').run(root,identity)
      scope=root
    }
    const roots=this.roots(scope)
    const job_id=randomUUID()
    this.append('sync.started',job_id,iso(),{job_id})
    let failed=0
    for(const root of roots){
      try{this.scan(root)}catch{this.errors.add(root);failed++}
    }
    if(this.lease)this.watchAll()
    this.append(failed?'sync.failed':'sync.finished',job_id,iso(),{job_id})
    this.updated?.()
    return {job_id,projects:roots.length,failed}
  }
  async connect(listen=listenPanels){
    this.panels??=await listen(this.dir,(kind,fields)=>{
      if(!this.db)return
      const id=fields.request_id
      // The durable cursor contains no owner text, selection or session hint.
      if(kind==='assistant.request')this.requests.set(id,fields)
      else this.requests.delete(id)
      this.append(kind,'assistant:'+id,iso(),{request_id:id})
      this.updated?.()
    })
  }
  changes({cursor,limit=100}){
    const last=this.db.prepare('SELECT coalesce(max(seq),0) n FROM changes').get().n
    const after=Number(cursor??0)
    if(after>last)return {reset:true,changes:[],next_cursor:0,has_more:false}
    const changes=this.db.prepare('SELECT seq,at,kind,ref,fields FROM changes WHERE seq>? ORDER BY seq LIMIT ?')
      .all(after,limit).map(row=>({...row,fields:JSON.parse(row.fields)}))
    for(const row of changes)if(row.kind==='assistant.request')
      row.fields=this.requests.get(row.fields.request_id)??{}
    const next=changes.at(-1)?.seq??last
    return {changes,next_cursor:next,has_more:next<last,reset:false}
  }

  unwatch(root){
    this.watchers.get(root)?.handle.close()
    this.watchers.delete(root)
  }
  watchOne(root){
    const {path,name,ino}=watchTarget(root)
    const old=this.watchers.get(root)
    if(old?.path===path&&old.ino===ino)return
    this.unwatch(root)
    // Before the first save follow creation of the missing directory chain.
    const handle=observe(path,file=>{
      if(this.watchers.get(root)?.handle!==handle)return
      if(Date.now()>=this.lease.until)return this.stop()
      if(file&&file!==name&&file!==basename(path)&&!file.startsWith(name+'/'))return
      try{
        if(!this.roots(root).includes(root))return this.unwatch(root)
        this.watchOne(root)
        if(this.scan(root))this.updated?.()
      }catch{this.errors.add(root)}
    },()=>{
      if(this.watchers.get(root)?.handle===handle){this.unwatch(root);this.errors.add(root)}
    })
    this.watchers.set(root,{handle,path,ino})
  }
  watchAll(){
    const roots=new Set(this.roots())
    for(const root of this.watchers.keys())if(!roots.has(root))this.unwatch(root)
    for(const root of roots){
      try{this.watchOne(root)}catch{this.errors.add(root);this.unwatch(root)}
    }
  }
  stop(){
    clearTimeout(this.expiry)
    this.lease=null
    for(const root of this.watchers.keys())this.unwatch(root)
  }
  watch(name,args){
    if(name!=='watch_start')check(this.lease?.id===args.id&&Date.now()<this.lease.until,'감시 임대가 만료되었습니다.')
    if(name==='watch_stop'){this.stop();return {stopped:true}}
    const id=args.id??randomUUID(),seconds=args.lease_seconds??this.lease.seconds
    this.lease={id,seconds,until:Date.now()+seconds*1000}
    clearTimeout(this.expiry)
    // Only a deadline. There is no polling or self-renewal.
    this.expiry=setTimeout(()=>this.stop(),seconds*1000).unref()
    this.watchAll()
    return {id,expires_at:new Date(this.lease.until).toISOString()}
  }
  async open(path,entry){
    const {root,fields}=openTarget(this.roots(),this.preview,path)
    const current=entry??this.entries(root).find(e=>e.fields.id===fields.id)
    await this.launch(root,path,false)
    const target=current?.fields??fields
    this.append('document.opened',target.id,iso(),{...target,version:current?.version??null})
    this.updated?.()
    return {shown:true,id:target.id}
  }
  async call(name,args={}){
    if(name.startsWith('document_session_'))return this.sessions.call(name.slice('document_session_'.length),args)
    switch(name){
      case 'assistant_reply':
        if(args.done)this.requests.delete(args.request_id)
        return this.panels?.reply(args)??{delivered:false}
      case 'spoke_info':return {id:'documents',contract:'qwen-spoke/1',capabilities:['sync','watch','changes','window','assistant'],watch_lifetime:'connection'}
      case 'spoke_health':return {engine:'ready',ok:!this.errors.size,errors:[...this.errors].map(basenameSafe),
        projects:this.roots().length,watching:this.watchers.size,
        last_sync_at:this.db.prepare("SELECT at FROM changes WHERE kind='sync.finished' ORDER BY seq DESC LIMIT 1").get()?.at??null}
      case 'settings_set':
        this.db.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run('sync_interval_minutes',JSON.stringify(args.sync_interval_minutes))
        return this.call('settings_get')
      case 'settings_get':return {sync_interval_minutes:JSON.parse(this.db.prepare("SELECT value FROM settings WHERE key='sync_interval_minutes'").get()?.value??'5')}
      case 'sync_run':return this.sync(args)
      case 'watch_start':case 'watch_renew':case 'watch_stop':return this.watch(name,args)
      case 'changes_list':return this.changes(args)
      case 'documents_list':case 'documents_search':return list(this.entries(args.workspace),args)
      case 'document_open':if(args.path)return this.open(args.path)
      // fall through to resolve a library ID
      case 'window_show':case 'document_versions':case 'document_read':{
        const entries=this.entries(args.workspace)
        const entry=args.id?entries.find(e=>e.fields.id===args.id):entries[0]
        check(entry,missing)
        if(name==='document_read')return readDocument(entry,args)
        if(name==='document_versions')return {id:entry.fields.id,versions:entry.doc.versions.map(({n,at,action})=>({version:n,at,action}))}
        const path=join(entry.root,entry.doc.path),latest=entry.doc.versions.at(-1)
        if(!latest?.copy)return this.open(path)
        // An AI save leaves the original in place. Resolve the immutable
        // version from its number, never from a client-provided path.
        const doc=documentOf(entry.root,path)
        const copy=versions(doc).find(v=>v.n===latest.n&&v.ext===latest.ext)
        check(copy,missing)
        openTarget(this.roots(),this.preview,copy.path)
        check(latest.file==='files/'+digest(read(copy.path))+'.'+copy.ext,missing)
        return this.open(copy.path,entry)
      }
      default:throw Error('지원하지 않는 문서 도구입니다.')
    }
  }
  close(){this.stop();this.sessions.close();this.panels?.close();this.panels=null;if(this.db){this.db.close();this.db=null}}
}
function basenameSafe(root){return {workspace:basename(root),error:'문서 기록 확인 필요'}}
