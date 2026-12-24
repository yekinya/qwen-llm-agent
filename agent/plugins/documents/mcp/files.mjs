import {accessSync,constants,lstatSync,realpathSync} from 'node:fs'
import {basename,dirname,extname,isAbsolute,join,relative,resolve,sep} from 'node:path'
import {libraryOf} from '../src/library.mjs'
import {digest,extensions,locate,parse,read,requireThat as check} from '../src/workspace.mjs'

const denied='등록된 작업 폴더와 파일 권한을 확인하세요.'
const clean=path=>typeof path==='string'&&path&&!/[\0-\x1f\x7f]/.test(path)&&!path.split(sep).includes('..')
const inside=(root,path)=>path.startsWith(root+sep)
const key=root=>digest(root).slice(0,20)
const ref=(root,id)=>'documents:'+key(root)+':'+id
const matching=(path,kind)=>{
  const stat=lstatSync(path)
  check(stat[kind]()&&realpathSync(path)===path,denied)
  return stat
}
function ownedDir(path){
  const st=matching(path,'isDirectory')
  check(st.uid===process.getuid()&&!(st.mode&0o022),denied)
  return st
}

// No client-supplied root is trusted just because it is writable. The live
// channel is minted by thread-registry.py and removed by session-host.py.
export function project(root,channel){
  check(clean(root)&&isAbsolute(root)&&resolve(root)===root&&root!==sep,denied)
  const stat=matching(root,'isDirectory')
  accessSync(root,constants.W_OK|constants.X_OK)
  const agent=join(root,'.agent')
  ownedDir(agent)
  ownedDir(join(agent,'threads'))
  if(channel!=null){
    check(/^[a-f0-9]{32}$/.test(channel),denied)
    ownedDir(join(agent,'threads',channel))
  }
  const file=join(agent,'cli/profile.json')
  check(matching(file,'isFile').uid===process.getuid(),denied)
  const profile=JSON.parse(read(file))
  check(!profile.disabledPlugins?.includes('documents'),denied)
  return {root,identity:stat.dev+':'+stat.ino}
}

// The library is an input, never an authority to open arbitrary paths.
export function libraryFile(root,path){
  check(clean(path)&&!isAbsolute(path),denied)
  const dir=libraryOf(root),file=join(dir,path)
  check(inside(dir,file),denied)
  matching(file,'isFile')
  return read(file)
}
export function watchTarget(root){
  // macOS uses kqueue for a file. Re-attach to the new inode on each
  // atomic rename. This also avoids one directory stream per library.
  if(process.platform==='darwin'){
    const path=join(libraryOf(root),'index.json')
    try{return {path,name:'index.json',ino:matching(path,'isFile').ino}}
    catch(e){if(e.code!=='ENOENT')throw e}
  }
  for(const [path,name] of [[libraryOf(root),'index.json'],[join(root,'.agent-local'),'documents'],[root,'.agent-local']]){
    try{const st=matching(path,'isDirectory');return {path,name,ino:st.ino}}
    catch(e){if(e.code!=='ENOENT')throw e}
  }
  throw Error(denied)
}

export function catalog(root){
  let index
  try{index=JSON.parse(libraryFile(root,'index.json'))}
  catch(e){if(e.code==='ENOENT')return [];throw e}
  return Object.values(index.documents).map(doc=>{
    const {path,created,updated,versions}=doc
    check(clean(path)&&!isAbsolute(path)&&Array.isArray(versions)&&
      !path.split(sep).some(x=>x.startsWith('.'))&&doc.id===digest(path).slice(0,12),denied)
    const timestamp=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))
    check(timestamp(created)&&timestamp(updated)&&versions.every(v=>
      timestamp(v.at)&&(v.n==null||Number.isSafeInteger(v.n)&&v.n>=0)),denied)
    const format=extname(path).slice(1).toLowerCase()
    const fields={id:ref(root,doc.id),title:basename(path),format,workspace:basename(root)}
    return {root,doc,fields,created,updated,version:versions.at(-1)?.n??null}
  })
}

export function openTarget(roots,preview,path){
  check(clean(path)&&isAbsolute(path)&&resolve(path)===path,denied)
  const attachment=inside(preview,path)
  let root
  if(attachment){
    check(/^[a-zA-Z0-9]{24}\/[^/]+$/.test(relative(preview,path)),denied)
    ownedDir(preview)
    root=dirname(path)
    ownedDir(root)
  }else{
    root=roots.filter(r=>inside(r,path)).sort((a,b)=>b.length-a.length)[0]
    check(root,denied)
  }
  const {name,ext}=locate(root,path)
  const st=matching(path,'isFile')
  check(st.nlink===1&&st.size<=32*1024*1024,denied)
  const id=digest(relative(root,path)).slice(0,12)
  return {root,fields:{id:ref(root,id),title:name,format:ext,workspace:attachment?'메일 첨부':basename(root)}}
}

async function content({root,doc},version){
  check(/^content\/[a-f0-9]{12}\/v\d+\.md$/.test(version.content)&&version.content.split('/')[1]===doc.id,denied)
  const {parseMarkdown}=await import('../src/focus.mjs')
  return parseMarkdown(libraryFile(root,version.content).toString('utf8')).map(b=>b.body)
}
async function extract(entry,version,paged=false){
  const ext=version.ext??entry.fields.format
  if(!version.file){
    return (await content(entry,version)).flatMap(b=>b.split(/\r?\n/).map(text=>({text,page:0})))
  }
  check(/^files\/[a-f0-9]{64}\.[a-z0-9]+$/.test(version.file)&&extensions.includes(ext),denied)
  const bytes=libraryFile(entry.root,version.file)
  let parsed
  // Word and spreadsheet XML has no physical page mapping. When the caller
  // asks for printed pages, use the same PDF conversion as the viewer.
  if(paged&&['docx','doc','odt','rtf','xlsx','xls','ods'].includes(ext)){
    if(bytes[0]===80)(await import('../formats/common.mjs')).archive(bytes,false)
    const {convert}=await import('../formats/convert.mjs')
    const {pdf}=await import('../formats/pdf.mjs')
    parsed=pdf((await convert(bytes,ext,['pdf'])).pdf)
  }else if(['docx','xlsx','pptx'].includes(ext)){
    const {packageText}=await import('../formats/office.mjs')
    parsed=packageText(bytes,ext)
  }else parsed=await parse(bytes,ext)
  try{return parsed.blocks.map(({text,page})=>({text,page}))}
  finally{parsed.close?.()}
}

const fold=s=>s.normalize('NFC').toLowerCase()
async function matches(entry,query,history){
  const term=fold(query)
  const {doc,fields}=entry
  if(fold(fields.title).includes(term))return true
  if(history&&(fold(doc.path).includes(term)||doc.versions.some(v=>fold(v.request??'').includes(term))))return true
  const v=doc.versions.at(-1)
  if(!v)return false
  if(v.content){
    try{return (await content(entry,v)).some(b=>fold(b).includes(term))}
    catch(e){if(!v.file||e.code!=='ENOENT')throw e}
  }
  return (await extract(entry,v)).some(b=>fold(b.text).includes(term))
}

export async function list(entries,{since,until,format,query,limit=50,cursor=0,include_history=false}){
  const from=since==null?-Infinity:new Date(since).getTime()
  const to=until==null?Infinity:new Date(until).getTime()+(typeof until==='string'&&until.length===10?86399999:0)
  check(from<=to,'검색 기간을 확인하세요.')
  const documents=[]
  let total=0,unreadable=0
  for(const entry of entries){
    const {fields,created,updated,version,doc}=entry
    const at=Date.parse(updated)
    if(at<from||at>to||(format&&fields.format!==format.toLowerCase()))continue
    if(query){
      try{if(!await matches(entry,query,include_history))continue}
      catch{unreadable++;continue}
    }
    if(total++<Number(cursor)||documents.length>=limit)continue
    const last=doc.versions.at(-1)
    documents.push({...fields,path:doc.path,created,updated,version,version_count:doc.versions.filter(v=>v.n>0).length,
      ...(include_history?{request:last?.request?.slice(0,100),tasks:last?.tasks?.slice(0,10).map(({title,status})=>({title,status}))}:{})})
  }
  const next=Number(cursor)+documents.length
  return {documents,total,unreadable,next_cursor:next<total?next:null}
}
export async function readDocument(entry,{version,page_from,page_to,paragraph_from=1,paragraph_to=Infinity,max_chars=32000}){
  const v=version==null?entry.doc.versions.at(-1):entry.doc.versions.find(v=>v.n===version)
  check(v,'문서 버전을 확인하세요.')
  const first=page_from??1,last=page_to??Infinity
  check(first<=last&&paragraph_from<=paragraph_to,'읽을 범위를 확인하세요.')
  const paged=page_from!=null||page_to!=null
  const blocks=await extract(entry,v,paged)
  const paragraphs=[]
  let remaining=max_chars,truncated=false
  for(let i=paragraph_from-1;i<Math.min(blocks.length,paragraph_to);i++){
    const {page,text}=blocks[i]
    const n=page==null?null:page+1
    if(paged&&(n==null||n<first||n>last))continue
    if(remaining<=0||paragraphs.length>=1000){truncated=true;break}
    paragraphs.push({paragraph:i+1,page:n,text:text.slice(0,remaining)})
    if(text.length>remaining)truncated=true
    remaining-=text.length+1
  }
  return {id:entry.fields.id,version:v.n,paragraphs,text:paragraphs.map(p=>p.text).join('\n'),truncated}
}
