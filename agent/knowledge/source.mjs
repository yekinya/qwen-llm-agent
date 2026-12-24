import { readFileSync, readdirSync, lstatSync, realpathSync } from 'node:fs'
import { basename, join, dirname, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { hash, vectorKey } from './embedding.mjs'
import { classify } from './taxonomy.mjs'

const defaults = fileURLToPath(new URL('../defaults/', import.meta.url))
const list = x => (Array.isArray(x) ? x : [x]).filter(v=>typeof v==='string').slice(0,32)
const sensitive = /-----BEGIN .*KEY|Bearer\s+\S{6}|sk-[a-z\d_-]{10}|AKIA[A-Z0-9]{16}|gh[pousr]_|github_pat_|xox[baprs]-|(?:password|token|secret|api[_-]?key|비밀번호)\s*[:=]\s*\S|:\/\/[^\s/]+@|[?&](?:key|token|password)=/i
const clean = s => s.replace(/[\p{Cc}\p{Cf}]/gu, c=>c==='\n'||c==='\t'?c:' ').trim()
const strip = s => s.replace(/\.md$/i,'').normalize('NFC').toLowerCase()
// The IPC process keeps only the latest snapshot. A changed file always gets reparsed.
let snapshot=new Map()

// Treat procedures and fenced examples as atomic. Do not inject a partial recipe.
function sections(body, path, local) {
  const rows = body.split('\n')
  if(path==='development/references/commands.md'||path==='diagnostics/references/triage.md'){
    const start=rows.findIndex(s=>s.startsWith('|'))
    const end=rows.findLastIndex(s=>s.startsWith('|'))
    if(start>=0&&end>start+1) return rows.slice(start+2,end+1).map(row=>({
      heading:row.split('|')[1].trim(),body:[...rows.slice(0,start),row,...rows.slice(end+1)].join('\n')
    }))
  }
  let heading='', fence='', pieces=[], lines=[], length=0
  function flush(){
    const part=lines.join('\n').trim()
    if(part && !/^#{1,6} [^\n]+$/.test(part)) pieces.push({heading,body:part})
    lines=[]
    length=0
  }
  for(const line of rows){
    const mark=line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1]
    if(mark){
      if(!fence) fence=mark
      else if(mark.startsWith(fence)&&line.trim()===mark) fence=''
    }
    if(!fence&&/^#{1,4}\s/.test(line)){
      flush()
      heading=line.replace(/^#+\s*/,'')
    }
    if(!fence&&!line.trim()&&length>(local?380:900))flush()
    if(local&&!fence&&!mark&&line.length>640&&!line.startsWith('|')){
      flush()
      // Plain prose only. Keep long commands, code blocks and tabular rows intact.
      let paragraph=''
      for(const sentence of line.split(/(?<=[.!?。])\s+/)){
        if(paragraph.length+sentence.length>640&&paragraph){
          pieces.push({heading,body:paragraph})
          paragraph=''
        }
        paragraph+=(paragraph?' ':'')+sentence
      }
      if(paragraph)pieces.push({heading,body:paragraph})
      continue
    }
    lines.push(line)
    length+=line.length+1
  }
  if(!fence)flush()
  return pieces
}

const unreachable=/차단|접근이?\s*불가|접속이?\s*불가|불가합니다|응답하지\s*않|장애|실패했|막혀|막혔|BLOCKED|HTTP\s*[45]\d\d|타임\s*아웃|시간\s*초과|timed? ?out|unreachable|refused|forbidden/i
export const stale=content=>/^(?:사용자 선택|자동 권장|오너 미응답)\s*·/.test(content)&&unreachable.test(content.split('→')[0])

function parseFile(raw, kind, path, mtime, tree){
  const head=raw.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)
  if(!head&&raw.startsWith('---\n'))throw Error('닫히지 않은 머리말')
  const meta=head ? parse(head[1],{maxAliasCount:0,logLevel:'error'})??{} : {}
  if(typeof meta!=='object'||Array.isArray(meta))throw Error('잘못된 머리말')
  if(['archived','draft','deprecated'].includes(meta.status)|| meta.워크트리 && meta.워크트리!==tree) return []
  if(kind==='note' && /^낮음/.test(meta.신뢰도)) return []
  const content=clean(raw.slice(head?.[0].length??0))
  // A question the owner once answered because something was unreachable at that moment. Recalled as
  // knowledge it brands the target: later sessions would repeat "blocked" without trying.
  if(kind==='note' && stale(content)) return []
  const name=content.match(/^#{1,4}\s+(.+)$/m)?.[1]||meta.유용성||basename(path,'.md')
  const title=clean(String(meta.title||name)).slice(0,110)
  const labels=['tags','language','audience','medium','핵심키워드','카테고리'].flatMap(k=>list(meta[k])).map(v=>clean(v).slice(0,60))
  const tags=[...new Set(['aliases','keywords','tags','핵심키워드','카테고리','name','description','language']
    .flatMap(k=>list(meta[k])))].join(' ').slice(0,550)
  const updated=Date.parse(meta.updated)||mtime
  const priority = Number.isFinite(meta.priority) ? Math.max(0,Math.min(1,meta.priority)) : 0.5
  const stem=kind+'/'+path
  const seen=new Map()
  return sections(content,path,kind==='project'||kind==='note').map(({heading,body})=>{
    const label=heading&&heading!==title?title+' · '+heading:title
    const anchor=stem+'#'+heading
    const index=seen.get(anchor)??0
    seen.set(anchor,index+1)
    const id=hash(anchor+'#'+index).slice(0,12)
    const contract=kind==='wiki'&&path.startsWith('workflows/')?[JSON.stringify([meta.needs,meta.evidence,meta.channel])]:[]
    const version=hash([label,tags,body,...contract].join('\n'))
    const input=label+' '+tags+'\n'+body
    const links=[
      ...list(meta.related), ...Array.from(body.matchAll(/\[\[([^\]|]+)[^\]]*\]\]/g), m=>m[1]),
      ...Array.from(body.matchAll(/\]\(([^)\s#]+\.md)(?:#[^)]*)?\)/gi),m=>posix.join(dirname(path),m[1]))
    ]
    return {id,kind,path,heading,language:meta.language,audience:meta.audience,medium:meta.medium,title:label,tags,body,priority,updated,version,input,key:vectorKey(input),
      ...classify(kind,path,meta,label,labels),
      links:links.map(s=>{
        const [target,anchor]=s.replace(/^\[\[|\]\]$/g,'').split('|')[0].split('#')
        return {target:strip(target),anchor:anchor&&strip(anchor)}
      }),aliases:list(meta.aliases)}
  })
}

export function sources(root, tree='main') {
  const next=new Map()
  const docs=new Map(), names=new Map(), edges=new Map(), skipped=[]
  const register=(name,d)=>{
    const key=d.kind+'/'+strip(name)
    if(!names.has(key)) names.set(key,[])
    names.get(key).push(d.id)
  }
  function scan(folder,kind,rel=''){
    if(!rel && (!lstatSync(folder,{throwIfNoEntry:false})?.isDirectory()||realpathSync(folder)!==folder)) return
    for(const e of readdirSync(join(folder,rel),{withFileTypes:true})){
      if(e.name.startsWith('.')||/^(?:archive|node_modules|index\.md)$/i.test(e.name)) continue
      const path=join(rel,e.name)
      if(e.isDirectory()){scan(folder,kind,path);continue}
      if(!e.isFile()||!path.endsWith('.md')) continue
      try{
        const file=join(folder,path), st=lstatSync(file)
        if(!st.isFile()||st.nlink!==1||st.size>262144||realpathSync(file)!==file) throw Error()
        const stamp=['r2',tree,st.dev,st.ino,st.size,st.mtimeMs,st.ctimeMs].join('/')
        let cached=snapshot.get(file)
        if(cached?.stamp!==stamp){
          const raw=readFileSync(file,'utf8').replace(/\r\n/g,'\n')
          if((kind==='note'||kind==='project')&&sensitive.test(raw)) throw Error()
          cached={stamp,parts:parseFile(raw,kind,path.normalize('NFC'),Math.floor(st.mtimeMs),tree)}
        }
        next.set(file,cached)
        for(const doc of cached.parts){
          docs.set(doc.id,doc)
          edges.set(doc.id,new Set())
          for(const name of [path,basename(path),doc.title,...doc.aliases]) register(name,doc)
        }
      }catch{skipped.push(kind+'/'+path)}
    }
  }
  scan(join(defaults,'manuals'),'manual')
  scan(join(defaults,'wiki'),'wiki')
  if(root){
    scan(join(root,'docs','knowledge'),'project')
    scan(join(root,'.agent','knowledge'),'note')
  }
  for(const d of docs.values()){
    for(const {target,anchor} of d.links) for(const id of names.get(d.kind+'/'+target)??[]){
      if(d.path===docs.get(id).path) continue
      if(anchor&&strip(docs.get(id).heading)!==anchor)continue
      edges.get(d.id).add(id)
      edges.get(id).add(d.id)
    }
  }
  snapshot=next
  return {docs,edges,skipped}
}
