import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, lstatSync, realpathSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { available, cache, embed } from './embedding.mjs'
import { sources } from './source.mjs'
import { terms } from './terms.mjs'

function open(root, vectors){
  let dir=root
  for(const sub of ['.agent-local','knowledge']){
    dir=join(dir,sub)
    if(!lstatSync(dir,{throwIfNoEntry:false})) mkdirSync(dir,{recursive:true,mode:0o700})
    if(!lstatSync(dir).isDirectory()||realpathSync(dir)!==dir) throw Error('안전하지 않은 지식 저장 경로')
  }
  const file=join(dir,'index.sqlite')
  try{writeFileSync(join(dir,'.gitignore'), '*\n',{flag:'wx',mode:0o600})}
  catch(error){if(error.code!=='EEXIST')throw error}
  for(const ext of ['','-wal','-shm','-journal']){
    const st=lstatSync(file+ext,{throwIfNoEntry:false})
    if(st&&(!st.isFile()||st.nlink!==1)) throw Error('지식 DB 링크 차단')
  }
  const db=new DatabaseSync(file,{allowExtension:vectors})
  db.exec('PRAGMA busy_timeout=800; PRAGMA trusted_schema=OFF; PRAGMA journal_mode=WAL;')
  db.exec(`CREATE TABLE IF NOT EXISTS chunk(id TEXT PRIMARY KEY, version TEXT, vkey TEXT, vector BLOB);
    CREATE TABLE IF NOT EXISTS facet(id TEXT PRIMARY KEY, category TEXT, form TEXT, source TEXT, labels TEXT);
    CREATE INDEX IF NOT EXISTS facet_category ON facet(category);
    CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(id UNINDEXED, heading, content);
    CREATE TABLE IF NOT EXISTS feedback(id TEXT, version TEXT, run TEXT, weight REAL, time INTEGER,
      PRIMARY KEY (id,version,run));`)
  return db
}

function transaction(db,fn){
  db.exec('BEGIN IMMEDIATE')
  try{fn();db.exec('COMMIT')}
  catch(error){db.exec('ROLLBACK'); throw error}
}

// Source text stays authoritative even if a workspace supplies a pre-existing index.
export async function index(root, {tree='main', lexical=false, batch=Infinity}={}){
  root=realpathSync(root)
  const {docs,edges,skipped}=sources(root,tree)
  let vectors=!lexical && available(), reason=vectors?'':lexical?'검색 설정':'모델 미설치'
  const db=open(root,vectors)
  try{
    if(vectors){
      try{(await import('sqlite-vec')).load(db)}
      catch{vectors=false;reason='sqlite-vec 로드 실패'}
      finally{db.enableLoadExtension(false)}
    }
    const before=new Map(db.prepare(`SELECT c.id,c.vkey,c.version,c.vector IS NOT NULL AS ready,f.category,f.form,f.labels
      FROM chunk c LEFT JOIN facet f ON c.id=f.id`).all().map(r=>[r.id,r]))
    const blobs=new Map()
    let warm
    for(const d of docs.values()){
      const old=before.get(d.id)
      if(!vectors||old?.vkey===d.key&&old.ready)continue
      if(!warm){
        try{warm=JSON.parse(readFileSync(join(cache,'vectors.json'),'utf8'))}catch{warm={}}
      }
      const cached=Buffer.from(warm[d.key]??'','base64')
      if(cached.length===1536) blobs.set(d.key,cached)
      else if(batch-->0){
        try{blobs.set(d.key,Buffer.from((await embed(d.input)).buffer))}
        catch{vectors=false;reason='임베딩 실행 실패'}
      }
    }
    // Compute expensive embeddings before taking the writer lock.
    const changed=before.size!==docs.size||[...docs.values()].some(d=>{
      const old=before.get(d.id)
      return old?.vkey!==d.key||old.version!==d.version||old.category!==d.category||old.form!==d.form||old.labels!==JSON.stringify(d.labels)
    })
    if(changed||blobs.size) transaction(db,()=>{
      const remove=db.prepare('DELETE FROM chunk WHERE id=?')
      const unlabel=db.prepare('DELETE FROM facet WHERE id=?')
      const label=db.prepare('INSERT OR REPLACE INTO facet VALUES (?,?,?,?,?)')
      const unindex=db.prepare('DELETE FROM search WHERE rowid=?')
      const put=db.prepare('INSERT INTO chunk VALUES (?,?,?,?)')
      const add=db.prepare('INSERT INTO search(rowid,id,heading,content) VALUES(?,?,?,?)')
      const revise=db.prepare('UPDATE chunk SET version=? WHERE id=? AND vkey=?')
      const fill=db.prepare('UPDATE chunk SET vector=? WHERE id=? AND vkey=? AND vector IS NULL')
      const existing=new Set()
      for(const row of db.prepare('SELECT rowid,id,vkey FROM chunk').all()){
        if(docs.get(row.id)?.key===row.vkey){existing.add(row.id);continue}
        unindex.run(row.rowid)
        remove.run(row.id)
        unlabel.run(row.id)
      }
      for(const d of docs.values()){
        const old=before.get(d.id), labels=JSON.stringify(d.labels)
        if(!existing.has(d.id)||old?.category!==d.category||old.form!==d.form||old.labels!==labels){
          label.run(d.id,d.category,d.form,d.kind,labels)
        }
        const vector=blobs.get(d.key)??null
        if(existing.has(d.id)){
          if(old?.version!==d.version) revise.run(d.version,d.id,d.key)
          if(vector) fill.run(vector,d.id,d.key)
          continue
        }
        const {lastInsertRowid}=put.run(d.id,d.version,d.key,vector)
        add.run(lastInsertRowid,d.id,terms(d.title+' '+d.tags).join(' '),terms(d.body).join(' '))
      }
    })
    const count=db.prepare('SELECT count(vector) AS n FROM chunk').get().n
    return {db,docs,edges,skipped,vectors,reason,count,changed}
  }catch(err){db.close();throw err}
}

export async function candidates(state,text,words,category){
  const {db}=state
  const scope=category?' AND id IN (SELECT id FROM facet WHERE category=? OR category LIKE ?)':''
  const args=category?[category,category+'.%']:[]
  const hits=new Map()
  function merge(rows,channel){
    rows.forEach(({id,score},i)=>{
      if(!hits.has(id))hits.set(id,{})
      Object.assign(hits.get(id),{[channel]:score,[channel+'Rank']:i+1})
    })
  }
  if(words.length)merge(db.prepare(`SELECT id,-bm25(search,0,4,1) AS score FROM search
    WHERE search MATCH ? ${scope} ORDER BY score DESC LIMIT 32`).all(words.map(w=>'"'+w+'"').join(' OR '),...args),'lex')
  if(state.vectors&&state.count){
    try{
      const q=await embed(text,true)
      merge(db.prepare(`SELECT id,1-vec_distance_cosine(vector,?) AS score FROM chunk
        WHERE length(vector)=1536 ${scope} ORDER BY score DESC LIMIT 24`).all(Buffer.from(q.buffer),...args),'sim')
    }catch{state.vectors=false;state.reason='벡터 검색 실패'}
  }
  return hits
}

export function ratings({db}){
  return new Map(db.prepare(`SELECT f.id, sum(weight) AS votes, max(CASE WHEN weight>0 THEN time END) AS lastGood,
    count(*) AS events FROM feedback f JOIN chunk c ON c.id=f.id AND c.version=f.version GROUP BY f.id`)
    .all().map(r=>[r.id,r]))
}

export function feedback({db},items,outcome,run=randomUUID(),now=Date.now()){
  const weight=new Map([['up',1],['down',-1],['passed',0.15],['failed',-0.1]]).get(outcome)
  if(!weight||!run) throw Error('평가는 up 또는 down으로 지정하세요')
  const put=db.prepare(`INSERT OR IGNORE INTO feedback SELECT id,version,?,?,? FROM chunk WHERE id=? AND version=?`)
  let changes=0
  transaction(db,()=>{
    for(const {id,version} of items) changes+=put.run(run,weight,now,id,version).changes
  })
  return changes
}
