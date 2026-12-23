// The owner's document records: every document made or edited here, what it said at
// each version and what was done to it, so it can be found and brought back later.
//
//   <project>/.agent-local/documents/
//     index.json          documents and their versions
//     log.jsonl           one line per action (request, completed tasks, version)
//     content/<id>/vN.md  the content at each version
//     files/<sha>.<ext>   the bytes of each version (kept even if the folder is deleted)
//
// Records stay on this machine with the project. They are written by whichever side did the
// work (the window on the host, or `qwen doc` in the session); nothing here leaves the computer.
import {basename,join,relative} from 'node:path'
import {appendFileSync,lstatSync,realpathSync,existsSync,mkdirSync,readFileSync,renameSync,writeFileSync,statSync} from 'node:fs'
import {createHash} from 'node:crypto'

const sha=data=>createHash('sha256').update(data).digest('hex')
export const libraryOf=root=>join(root,'.agent-local','documents')

// The library belongs to the project. Never follow a link supplied in a
// project checkout while recording an approved copy.
function prepareDirectory(root,dir){
  for(const part of relative(root,dir).split('/')){
    root=join(root,part)
    if(!existsSync(root))mkdirSync(root,{mode:0o700})
    if(!lstatSync(root).isDirectory()||realpathSync(root)!==root)throw Error('문서 기록 폴더 확인 필요')
  }
}
function plain(path){
  const stat=lstatSync(path,{throwIfNoEntry:false})
  if(stat&&(!stat.isFile()||stat.nlink!==1))throw Error('문서 기록 파일 확인 필요')
  return path
}
function load(dir){
  try{return JSON.parse(readFileSync(join(dir,'index.json'),'utf8'))}catch{return {version:1,documents:{}}}
}
function store(dir,index){
  const temp=join(dir,'.index.'+process.pid+'.tmp')
  writeFileSync(temp,JSON.stringify(index,null,1),{mode:0o600,flag:'wx'})
  renameSync(temp,join(dir,'index.json'))
}
const idOf=rel=>sha(rel).slice(0,12)
const now=()=>new Date().toISOString()

/**
 * Record one action on a document.
 * entry: {path (top file), action: 'create'|'edit'|'ai'|'focus'|'restore'|'save', request?, tasks?, version?, bytes?, ext?, content?}
 */
export function record(root,entry){
  try{
    const dir=libraryOf(root)
    prepareDirectory(root,join(dir,'files'))
    plain(join(dir,'index.json'))
    const rel=relative(root,entry.path)
    const id=idOf(rel)
    const index=load(dir)
    const doc=index.documents[id]??={id,path:rel,title:basename(rel),created:now(),versions:[]}
    doc.path=rel
    doc.title=basename(rel)
    doc.updated=now()
    let file=null
    if(entry.bytes){
      const hash=sha(entry.bytes)
      file=`files/${hash}.${entry.ext}`
      if(!existsSync(plain(join(dir,file))))writeFileSync(join(dir,file),entry.bytes,{mode:0o600,flag:'wx'})
    }
    let content=null
    if(typeof entry.content==='string'){
      const n=entry.version??doc.versions.length
      content=`content/${id}/v${n}.md`
      prepareDirectory(root,join(dir,'content',id))
      writeFileSync(plain(join(dir,content)),entry.content,{mode:0o600})
    }
    const tasks=(entry.tasks??[]).map(t=>({title:String(t.title).slice(0,80),status:t.status,...(t.reason&&t.status!=='done'?{reason:String(t.reason).slice(0,200)}:{})}))
    if(file||content)doc.versions.push({n:entry.version??null,at:now(),action:entry.action,...(entry.copy?{copy:true}:{}),file,content,ext:entry.ext??null,
      request:entry.request?String(entry.request).slice(0,2000):null,tasks})
    store(dir,index)
    appendFileSync(plain(join(dir,'log.jsonl')),JSON.stringify({at:now(),id,path:rel,action:entry.action,version:entry.version??null,
      request:entry.request?String(entry.request).slice(0,2000):null,tasks})+'\n',{mode:0o600})
    return {id}
  }catch(e){
    // a record that cannot be written must not undo the save that already happened
    return {error:e.message}
  }
}

export function documents(root,query=''){
  const index=load(libraryOf(root))
  const q=query.trim().toLowerCase()
  const list=Object.values(index.documents)
  const match=doc=>{
    if(!q)return true
    if(doc.path.toLowerCase().includes(q))return true
    if(doc.versions.some(v=>v.request?.toLowerCase().includes(q)))return true
    const last=[...doc.versions].reverse().find(v=>v.content)
    if(!last)return false
    try{return readFileSync(join(libraryOf(root),last.content),'utf8').toLowerCase().includes(q)}catch{return false}
  }
  return list.filter(match).sort((a,b)=>String(b.updated).localeCompare(String(a.updated)))
}
export function findDocument(root,key){
  const index=load(libraryOf(root))
  const list=Object.values(index.documents)
  return index.documents[key]??list.find(d=>d.path===key)??list.find(d=>d.title===key)??
    list.find(d=>d.path.endsWith('/'+key))??null
}
export function versionBytes(root,doc,n){
  const v=n==null?[...doc.versions].reverse().find(x=>x.file):doc.versions.find(x=>x.n===n&&x.file)
  if(!v)return null
  return {bytes:readFileSync(join(libraryOf(root),v.file)),ext:v.ext,version:v}
}
export function versionContent(root,doc,n){
  const v=n==null?[...doc.versions].reverse().find(x=>x.content):doc.versions.find(x=>x.n===n&&x.content)
  if(!v)return null
  return readFileSync(join(libraryOf(root),v.content),'utf8')
}
export function size(root){
  try{return statSync(join(libraryOf(root),'index.json')).size}catch{return 0}
}
