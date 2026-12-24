import {readFileSync,writeFileSync,existsSync,renameSync,mkdirSync,lstatSync,realpathSync,unlinkSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {parseFragment} from 'parse5'
import {randomUUID} from 'node:crypto'
import {cache,embed,available,hash,revision} from './embedding.mjs'

const compact=s=>s.replace(/\s+/g,' ').trim()
const ignore=new Set(['style','script','noscript','iframe','object','svg','nav','form','button','template'])
const blocks=new Set(['p','li','br','tr','pre','dd','dt','div','section'])
// Preserve anchors and code formatting. Never render, evaluate or follow links.
export function sections(html,path){
  const rows=[]
  let title='',anchor='',body='',trail=[]
  function flush(){
    const text=body.replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim()
    if(text)rows.push({name:trail.filter(Boolean).join(' / ').slice(0,280)||title||path,anchor,text})
    body=''
  }
  function walk(node,pre=false,heading=false){
    const tag=node.tagName
    if(ignore.has(tag)||node.attrs?.some(a=>a.name==='aria-hidden'&&a.value==='true'))return
    if(node.nodeName==='#text'){
      body+=pre?node.value:node.value.replace(/\s+/g,' ')
      return
    }
    const depth=/^h[1-5]$/.test(tag)?Number(tag[1]):0
    if(depth&&!heading){
      flush()
      for(const child of node.childNodes)walk(child,false,true)
      const name=compact(body).replace(/[¶#\u200b]+$/,'').trim().slice(0,150)
      if(!title)title=name
      trail.length=depth-1
      trail.push(name)
      body=''
      anchor=node.attrs.find(a=>a.name==='id')?.value||''
      return
    }
    if(blocks.has(tag))body+='\n'
    if(tag==='td'||tag==='th')body+=' '
    for(const child of node.childNodes??[])walk(child,pre||tag==='pre',heading)
    if(blocks.has(tag)){
      body+='\n'
      if(!pre&&!heading&&body.length>3200)flush()
    }
  }
  walk(parseFragment(html))
  flush()
  return {title:title||path,rows}
}

async function volume(book,dir){
  if(!/^[a-z0-9_.~-]+$/.test(book.slug)||book.db_size>140e6)throw Error('자료 식별자·크기 확인 필요')
  const path=join(dir,book.slug+'.json')
  let buf
  if(existsSync(path)){
    if(!lstatSync(path).isFile())throw Error('원본 경로 확인 필요')
    buf=readFileSync(path)
  }else{
    const response=await fetch('https://documents.devdocs.io/'+book.slug+'/db.json',{
      redirect:'error',signal:AbortSignal.timeout(120000)})
    if(!response.ok)throw Error('원본 HTTP '+response.status)
    const parts=[]
    let n=0
    for await(const part of response.body){
      if((n+=part.length)>book.db_size)throw Error('원본 분량 변경')
      parts.push(part)
    }
    buf=Buffer.concat(parts)
  }
  if(hash(buf)!==book.sha256)throw Error(book.slug+' 원본 변경 · 버전과 해시 재검토 필요')
  if(!existsSync(path))writeFileSync(path,buf,{mode:0o600,flag:'wx'})
  return JSON.parse(buf.toString())
}

export async function buildBooks(){
  if(process.env.QWEN4_SANDBOX_MODE)throw Error('공통 원문 설치는 호스트의 qwen knowledge library setup 에서 실행하세요.')
  const dir=join(cache,'library'),raw=join(dir,'raw')
  for(const folder of [cache,dir,raw]){
    mkdirSync(folder,{recursive:true,mode:0o700})
    if(realpathSync(folder)!==resolve(folder))throw Error('원본 캐시 경로 확인 필요')
  }
  const list=JSON.parse(readFileSync(new URL('library.lock.json',import.meta.url)))
  const target=join(dir,'books.sqlite'),temp=target+'.'+randomUUID()
  const db=new DatabaseSync(temp)
  let done=false
  const vectors=available()
  try{
    db.exec(`PRAGMA trusted_schema=OFF; PRAGMA journal_mode=OFF;
      CREATE TABLE book(slug TEXT PRIMARY KEY, name TEXT, version TEXT, home TEXT, attribution TEXT);
      CREATE TABLE page(id INTEGER PRIMARY KEY, slug TEXT, path TEXT, title TEXT, vector BLOB);
      CREATE INDEX pages_by_book ON page(slug);
      CREATE VIRTUAL TABLE passage USING fts5(slug, pid UNINDEXED, anchor UNINDEXED, title, heading, content);
      CREATE TABLE sections(pid INTEGER PRIMARY KEY, first INTEGER, last INTEGER);
      CREATE TABLE metadata(revision TEXT, manifest TEXT)`)
    db.prepare('INSERT INTO metadata VALUES(?,?)').run(vectors?revision:'',hash(JSON.stringify(list)))
    const insert=db.prepare('INSERT INTO page VALUES(NULL,?,?,?,?)')
    const add=db.prepare('INSERT INTO passage VALUES(?,?,?,?,?,?)')
    const bounds=db.prepare('INSERT INTO sections VALUES(?,?,?)')
    for(const book of list){
      const items=await volume(book,raw)
      db.exec('BEGIN')
      db.prepare('INSERT INTO book VALUES(?,?,?,?,?)').run(book.slug,book.name,book.release??'',book.home??'',book.attribution??'')
      let count=0
      for(const [path,html] of Object.entries(items)){
        if(!path||path.includes('..')||typeof html!=='string')continue
        const {title,rows}=sections(html,path)
        if(!rows.length)continue
        const heading=rows.slice(0,4).map(r=>r.name.replace(title,'')).join(' ')
        const summary=compact(book.name+' '+title+' '+path.replace(/[-/_]/g,' ')+' '+heading).slice(0,170)
        const vec=vectors?Buffer.from((await embed(summary)).buffer):null
        const {lastInsertRowid:id}=insert.run(book.slug,path,title,vec)
        let last
        for(const r of rows)last=add.run(book.slug,id,r.anchor,title,r.name,r.text).lastInsertRowid
        bounds.run(id,last-rows.length+1,last)
        count+=rows.length
      }
      db.exec('COMMIT')
      console.error(book.slug+' · '+count+'절')
    }
    db.exec("INSERT INTO passage(passage) VALUES('optimize')")
    if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('원문 색인 손상')
    done=true
  }finally{
    db.close()
    if(!done&&existsSync(temp))unlinkSync(temp)
  }
  renameSync(temp,target)
  return '원문 색인 완료 · '+list.length+'종 · '+(vectors?'페이지 벡터 + 절별 FTS5':'절별 FTS5')
}
