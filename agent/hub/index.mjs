import Database from 'better-sqlite3-multiple-ciphers'
import {chmodSync,existsSync,lstatSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomBytes} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {agent,home,privateDir} from './paths.mjs'

function indexKey(dir,create){
  const file=join(dir,'index.key')
  let key,warning
  // Tests never touch a login keychain, including on macOS.
  const isolated=!!process.env.QWEN_HUB_HOME || dir!==home
  if(!isolated && !(process.platform==='linux' && existsSync(file))){
    const p=spawnSync('/usr/bin/python3',['-IB',join(agent,'hub/key.py'),create?'create':'read'],
      {encoding:'utf8',timeout:30000})
    if(p.status===0)key=p.stdout
    else if(process.platform!=='linux'||p.status!==42)throw Error('허브 색인 키 저장소 확인 필요')
  }
  if(key===undefined){
    warning='색인 키를 사용자 전용 파일(0600)에 보관 중'
    if(!isolated)console.error(warning)
    if(create && !existsSync(file))writeFileSync(file,randomBytes(32).toString('hex'),{mode:0o600,flag:'wx'})
    const st=lstatSync(file)
    if(!st.isFile() || st.uid!==process.getuid() || st.nlink!==1 || st.mode & 0o077)throw Error('키 파일 권한 확인 필요')
    key=readFileSync(file,'utf8')
  }
  if(!/^[a-f0-9]{64}$/.test(key))throw Error('색인 키 확인 필요')
  return {key,warning}
}

const searchable=new Set(['title','subject','from','from_name','from_address','sender','sender_name','sender_address',
  'address','addresses','email','to','cc','name','preview','snippet','filename','file_name','filenames','file_names','attachment_names','attachments','attachment_name'])
const extra=new Set(['thread','thread_id','has_attachment','has_attachments','unread','read','flagged','mailbox','folder',
  'is_read','is_flagged','flags','folder_id','job_id','completed','total','vip','is_vip','needs_reply','reply_needed','deadline','due_at','start','end','status','deleted','size','location'])
const scalar=x=>typeof x==='string'?x.slice(0,512):['number','boolean'].includes(typeof x)?x:undefined
function metadata(fields){
  const out={}
  for(const [k,v] of Object.entries(fields??{})){
    if(!searchable.has(k)&&!extra.has(k))continue
    const pick=x=>x && typeof x==='object'?
      ['name','address','email','filename'].map(key=>scalar(x[key])).filter(Boolean).join(' ').slice(0,512):scalar(x)
    if(Array.isArray(v))out[k]=v.slice(0,16).map(pick).filter(Boolean)
    else if(pick(v)!==undefined)out[k]=pick(v)
  }
  return out
}
const iso=at=>new Date(at).toISOString()
export const retention=90*86400000

export class Index {
  constructor(dir=home){
    privateDir(dir)
    const file=join(dir,'index.db')
    const st=lstatSync(file,{throwIfNoEntry:false})
    if(st && (!st.isFile() || st.uid!==process.getuid() || st.nlink!==1))throw Error('색인 경로 확인 필요')
    const {key,warning}=indexKey(dir,!st)
    this.warning=warning
    const db=this.db=new Database(file)
    chmodSync(file,0o600)
    try{
      db.pragma("cipher='sqlcipher'")
      db.pragma('legacy=4')
      db.key(Buffer.from(key))
      db.exec(`
        PRAGMA temp_store=MEMORY;
        PRAGMA foreign_keys=ON;
        CREATE TABLE IF NOT EXISTS cursors(app TEXT PRIMARY KEY, cursor TEXT, seq INTEGER);
        CREATE TABLE IF NOT EXISTS items(app TEXT, ref TEXT, kind TEXT, at TEXT, account TEXT, fields_json TEXT, PRIMARY KEY(app,ref));
        CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5(terms);
        CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY AUTOINCREMENT, app TEXT, kind TEXT, ref TEXT, at TEXT, fields_json TEXT);
        CREATE INDEX IF NOT EXISTS activity_at ON activity(at);
        CREATE INDEX IF NOT EXISTS activity_kind ON activity(kind,id);
        CREATE TABLE IF NOT EXISTS insights(
          activity_id INTEGER PRIMARY KEY REFERENCES activity ON DELETE CASCADE, at TEXT, fields_json TEXT);
        CREATE TABLE IF NOT EXISTS pending(
          activity_id INTEGER PRIMARY KEY REFERENCES activity ON DELETE CASCADE, fields_json TEXT);
        CREATE TABLE IF NOT EXISTS state(key TEXT PRIMARY KEY, value TEXT);
      `)
    }catch(error){db.close();throw error}
    this.apply=db.transaction((app,changes,cursor,now)=>{
      let seq=this.position(app)?.seq??-1
      const lookup=db.prepare('SELECT rowid, fields_json FROM items WHERE app=? AND ref=?')
      const remove=db.prepare('DELETE FROM items_fts WHERE rowid=?')
      const upsert=db.prepare(`INSERT INTO items VALUES(?,?,?,?,?,?) ON CONFLICT(app,ref) DO UPDATE SET
        kind=excluded.kind,at=excluded.at,account=coalesce(excluded.account,items.account),fields_json=excluded.fields_json RETURNING rowid`)
      const index=db.prepare('INSERT INTO items_fts(rowid,terms) VALUES (?,?)')
      const log=db.prepare('INSERT INTO activity(app,kind,ref,at,fields_json) VALUES(?,?,?,?,?)')
      const pending=db.prepare('INSERT INTO pending VALUES(?,?)')
      for(const e of changes){
        if(!Number.isSafeInteger(e.seq)||e.seq<0)throw Error('seq')
        if(e.seq<=seq)continue
        seq=e.seq
        if(typeof e.ref!=='string'||!e.ref||e.ref.length>2048||!/^[a-z][a-z0-9_.-]{0,100}$/i.test(e.kind))throw Error('change')
        const at=iso(e.at), fields=metadata(e.fields)
        const old=lookup.get(app,e.ref)
        if(old)remove.run(old.rowid)
        if(fields.deleted===true || /\.(deleted|removed|discarded)$/.test(e.kind)){
          db.prepare('DELETE FROM items WHERE app=? AND ref=?').run(app,e.ref)
        }else{
          // Read/flag changes often carry only the changed attributes.
          const latest={...JSON.parse(old?.fields_json??'{}'),...fields}
          const {rowid}=upsert.get(app,e.ref,e.kind,at,scalar(e.account)??null,JSON.stringify(latest))
          index.run(rowid,Object.keys(latest).filter(k=>searchable.has(k)).map(k=>latest[k]).flat().join(' '))
        }
        if(at<iso(now-retention))continue
        const json=JSON.stringify(fields)
        const {lastInsertRowid}=log.run(app,e.kind,e.ref,at,json)
        if(!e.kind.startsWith('sync.'))pending.run(lastInsertRowid,'{}')
      }
      db.prepare('INSERT OR REPLACE INTO cursors VALUES(?,?,?)').run(app,JSON.stringify(cursor??null),seq)
    })
  }
  position(app){
    const row=this.db.prepare('SELECT * FROM cursors WHERE app=?').get(app)
    if(row) return {cursor:JSON.parse(row.cursor),seq:row.seq}
  }
  reset(app){
    const db=this.db
    db.transaction(()=>{
      db.prepare('DELETE FROM items_fts WHERE rowid IN (SELECT rowid FROM items WHERE app=?)').run(app)
      for(const table of ['items','activity','cursors'])db.prepare('DELETE FROM '+table+' WHERE app=?').run(app)
    })()
  }
  prune(now){
    this.db.prepare('DELETE FROM activity WHERE at < ?').run(iso(now-retention))
  }
  get(key){
    const row=this.db.prepare('SELECT value FROM state WHERE key=?').get(key)
    return row && JSON.parse(row.value)
  }
  set(key,value){
    this.db.prepare('INSERT OR REPLACE INTO state VALUES(?,?)').run(key,JSON.stringify(value))
  }
  query({query,apps,kinds,since,limit=30,ids}={}){
    const where=[],args=[]
    const search=query!==undefined
    if(search){
      const words=query.normalize('NFC').match(/[\p{L}\p{N}\p{M}]+/gu)
      if(!words?.length)return []
      where.push('items_fts MATCH ?')
      args.push(words.map(w=>'"'+w+'"*').join(' AND '))
    }
    for(const [name,values] of [['app',apps],['kind',kinds],['id',ids]]){
      if(!values)continue
      if(!values.length)return []
      where.push('a.'+name+' IN ('+values.map(()=>'?').join(',')+')')
      args.push(...values)
    }
    if(since!==undefined){where.push('a.at>=?');args.push(iso(since))}
    const select=search?'SELECT a.* FROM items_fts JOIN items a ON a.rowid=items_fts.rowid':
      'SELECT a.*,i.fields_json AS insight FROM activity a LEFT JOIN insights i ON i.activity_id=a.id'
    return this.db.prepare(select+(where.length?' WHERE '+where.join(' AND '):'')+
      (search?' ORDER BY rank,a.at DESC':' ORDER BY a.at DESC,a.id DESC')+' LIMIT ?')
      .all(...args,Math.min(100,Math.max(1,limit))).map(({fields_json,insight,...row})=>({
        ...row,fields:JSON.parse(fields_json),...(insight?{insight:JSON.parse(insight)}:{})}))
  }
  close(){this.db.close()}
}
