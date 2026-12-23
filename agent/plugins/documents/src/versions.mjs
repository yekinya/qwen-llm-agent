// Where an edited document and its history live.
//
//   테스트 문서.hwp              the current version (what the owner opens)
//   테스트 문서/
//     테스트 문서(원본).hwp       the file as it was before the first edit
//     테스트 문서.md              its content, for reading and focused editing
//     테스트 문서 v1.hwp …        every saved version, never overwritten
//
// Nothing is lost: the original is copied before the first change, every version
// is written once with an exclusive create, and the top file is replaced only when
// it still holds the last version (or the original). A top file changed elsewhere
// is kept as its own version first.
import {basename,dirname,extname,join,relative} from 'node:path'
import {realpathSync,closeSync,existsSync,fsyncSync,mkdirSync,openSync,readdirSync,renameSync,statSync,unlinkSync,writeFileSync} from 'node:fs'
import {digest,locate,enabled,read,requireThat as check} from './workspace.mjs'

const ORIGINAL='(원본)'
const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')

function writeOnce(path,data){
  const fd=openSync(path,'wx',0o600)
  try{writeFileSync(fd,data);fsyncSync(fd)}
  catch(e){closeSync(fd);unlinkSync(path);throw e}
  closeSync(fd)
}
function replaceFile(path,data){
  const temp=join(dirname(path),'.'+basename(path)+'.'+process.pid+'.tmp')
  writeOnce(temp,data)
  try{renameSync(temp,path)}catch(e){try{unlinkSync(temp)}catch{};throw e}
}
const isDir=p=>{try{return statSync(p).isDirectory()}catch{return false}}
const isFile=p=>{try{return statSync(p).isFile()}catch{return false}}

// The document a path belongs to: the top file itself, or a version or the original inside its folder.
export function documentOf(root,path){
  const ext=extname(path).slice(1).toLowerCase()
  const name=basename(path,extname(path))
  const parent=dirname(path)
  const folderStem=basename(parent)
  const inside=new RegExp('^'+escape(folderStem)+'( v\\d+|'+escape(ORIGINAL)+')$')
  if(parent!==root&&inside.test(name))return home(dirname(parent),folderStem,ext)
  return home(parent,name,ext)
}
function home(dir,stem,ext){
  let folder=join(dir,stem)
  // a folder of the same name that holds something else is left alone
  if(isDir(folder)&&!ours(folder,stem))folder=join(dir,stem+' (문서 기록)')
  return {stem,ext,dir,top:join(dir,stem+'.'+ext),folder}
}
// a folder we made carries a small marker; older ones are known by their version or original files
const MARKER='.문서 기록'
function ours(folder,stem){
  const mine=new RegExp('^'+escape(stem)+'( v\\d+|'+escape(ORIGINAL)+')\\.\\w+$|^'+escape(stem)+'\\.md$')
  const all=readdirSync(folder)
  const names=all.filter(n=>!n.startsWith('.'))
  return all.includes(MARKER)||names.length===0||names.some(n=>mine.test(n))
}
export function makeFolder(folder){
  mkdirSync(folder,{recursive:true})
  const marker=join(folder,MARKER)
  if(!existsSync(marker))try{writeFileSync(marker,'qwen documents: 이 폴더는 같은 이름 문서의 원본·버전·내용 파일을 보관합니다.\n',{flag:'wx',mode:0o600})}catch{}
}

export function versions(home){
  if(!isDir(home.folder))return []
  const pattern=new RegExp('^'+escape(home.stem)+' v(\\d+)\\.(\\w+)$')
  return readdirSync(home.folder).map(name=>{const m=name.match(pattern);return m&&{n:Number(m[1]),ext:m[2],name,path:join(home.folder,name)}})
    .filter(Boolean).sort((a,b)=>a.n-b.n)
}
export const originalOf=home=>{
  if(!isDir(home.folder))return null
  const name=readdirSync(home.folder).find(n=>n.startsWith(home.stem+ORIGINAL+'.'))
  return name?join(home.folder,name):null
}

// Write `data` as the next version and make it the top file. Returns where everything went.
export function commitVersion(root,path,ext,data,{content}={}){
  const doc=documentOf(root,path)
  const target={...doc,ext,top:join(doc.dir,doc.stem+'.'+ext)}
  makeFolder(target.folder)
  // keep the original before anything changes
  let original=originalOf(target)
  if(!original){
    const source=[target.top,doc.top,path].find(p=>isFile(p))
    if(source){
      original=join(target.folder,doc.stem+ORIGINAL+extname(source).toLowerCase())
      writeOnce(original,read(source))
    }
  }
  const list=versions(target)
  let n=list.at(-1)?.n??0
  const notes=[]
  if(isFile(target.top)){
    const now=digest(read(target.top))
    const known=new Set([list.at(-1)&&digest(read(list.at(-1).path)),original&&digest(read(original))].filter(Boolean))
    if(!known.has(now)){
      n++
      writeOnce(join(target.folder,`${doc.stem} v${n}.${ext}`),read(target.top))
      notes.push(`v${n}: 다른 곳에서 바뀐 내용을 보관`)
    }
  }
  n++
  const versionPath=join(target.folder,`${doc.stem} v${n}.${ext}`)
  writeOnce(versionPath,data)
  replaceFile(target.top,data)
  let markdown=null
  if(typeof content==='string'){
    markdown=join(target.folder,doc.stem+'.md')
    replaceFile(markdown,content)
  }
  locate(root,relative(root,target.top)) // the top file must still be an ordinary file in the project
  return {path:target.top,name:basename(target.top),ext,version:n,versionPath,versionName:basename(versionPath),
    folder:target.folder,original,markdown,notes,digest:digest(data)}
}

// A file made from the document (PDF, a marked page): it goes in the folder, named after the document.
export function saveBeside(root,path,ext,data,label=''){
  const doc=documentOf(root,path)
  makeFolder(doc.folder)
  const base=doc.stem+(label?' '+label:'')
  for(let i=1;i<=999;i++){
    const name=base+(i>1?` (${i})`:'')+'.'+ext
    const target=join(doc.folder,name)
    if(existsSync(target))continue
    writeOnce(target,data)
    return {name,path:target,ext,folder:doc.folder}
  }
  throw Error('저장할 이름을 정하지 못했습니다.')
}

/**
 * Save a new version with its content file, and record what was done in the owner's library.
 * how: {action:'edit'|'ai'|'focus'|'restore'|'patch', request?, tasks?}
 */
export async function saveVersion(root,path,ext,data,how={}){
  const doc=documentOf(root,path)
  let content=null
  try{
    const {toMarkdown}=await import('./focus.mjs')
    const n=versions({...doc,ext}).at(-1)?.n??0
    content=await toMarkdown(data,ext,{name:doc.stem+'.'+ext,version:'v'+(n+1)})
  }catch{} // a format without a content view still saves
  const saved=commitVersion(root,path,ext,data,{content:content??undefined})
  const {record}=await import('./library.mjs')
  if(saved.notes.length){
    const kept=versions({...doc,ext}).find(v=>v.n===saved.version-1)
    if(kept)record(root,{path:saved.path,action:'external',version:kept.n,bytes:read(kept.path),ext,request:'다른 곳에서 바뀐 내용을 보관'})
  }
  record(root,{path:saved.path,action:how.action??'edit',request:how.request,tasks:how.tasks,version:saved.version,bytes:data,ext,content:content??undefined})
  return saved
}

// The content file of a document, if one was written.
export function markdownOf(root,path){
  const doc=documentOf(root,path)
  const file=join(doc.folder,doc.stem+'.md')
  return isFile(file)?file:null
}
export {check}

// A panel may add immutable versions, never replace the input or a sidecar.
// Compare both the file and the latest version, including saves by other windows.
export function sourceRevision(root,path){
  const doc=documentOf(root,locate(root,path).path)
  check(realpathSync(doc.dir)===doc.dir,'문서 폴더를 확인하세요.')
  if(existsSync(doc.folder))check(realpathSync(doc.folder)===doc.folder,'문서 기록 폴더의 링크는 허용하지 않습니다.')
  return digest(read(path))+':'+(versions(doc).at(-1)?.n??0)
}

export async function saveCopy(root,path,ext,data,{request,tasks,expected,action='ai',signal,authorize}={}){
  const doc=documentOf(root,path)
  const {record}=await import('./library.mjs')
  const {toMarkdown}=await import('./focus.mjs')
  const content=await toMarkdown(data,ext,{name:doc.stem+'.'+ext}).catch(()=>undefined)
  signal?.throwIfAborted()
  authorize?.()
  check(enabled(root)&&sourceRevision(root,path)===expected,'원본 또는 버전이 변경되었습니다. 다시 열어 주세요.')
  check(/^[a-z0-9]+$/.test(ext)&&data.length>0&&data.length<=32*1024*1024,'저장할 형식과 크기를 확인하세요.')
  makeFolder(doc.folder)
  let original=originalOf(doc)
  if(!original){
    original=join(doc.folder,doc.stem+ORIGINAL+extname(path).toLowerCase())
    writeOnce(original,read(path))
  }
  const version=(versions(doc).at(-1)?.n??0)+1
  const versionName=doc.stem+' v'+version+'.'+ext
  const versionPath=join(doc.folder,versionName)
  writeOnce(versionPath,data)
  const recorded=record(root,{path:doc.top,copy:true,action,version,bytes:data,ext,request,tasks,content})
  return {name:versionName,path:versionPath,versionPath,versionName,version,ext,original,folder:doc.folder,
    digest:digest(data),notes:recorded.error?['문서 기록을 갱신하지 못했습니다.']:[]}
}
