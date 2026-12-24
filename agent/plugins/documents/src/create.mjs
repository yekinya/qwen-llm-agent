// New documents: from a template of the wiki (wiki/templates/<format>/*.md) or blank.
// A template page names a built-in builder (templates.mjs) or carries its own
// ```spec block with {{필드}} slots. Values come only from the owner's request.
import {readFileSync,realpathSync} from 'node:fs'
import {openSync,writeFileSync,fsyncSync,closeSync,unlinkSync,existsSync} from 'node:fs'
import {join,basename,extname,resolve,relative,isAbsolute} from 'node:path'
import {findTemplate,templateSpec} from './templates.mjs'
import {buildDocument} from '../formats/hangul-build.mjs'
import {readTemplate,listTemplates} from '../gate/common-skill.mjs'
import {requireThat as check,enabled} from './workspace.mjs'

const BLANK=['hwp','hwpx','docx','pptx']

/** Writes next to nothing: a new name in the folder, never over a file. */
function writeNew(dir,stem,ext,bytes){
  for(let i=0;i<=999;i++){
    const name=stem+(i?'-'+String(i).padStart(2,'0'):'')+'.'+ext
    const path=join(dir,name)
    let fd
    try{fd=openSync(path,'wx',0o600)}catch(e){if(e.code==='EEXIST')continue;throw e}
    try{writeFileSync(fd,bytes);fsyncSync(fd)}catch(e){closeSync(fd);unlinkSync(path);throw e}
    closeSync(fd)
    return {name,path}
  }
  throw Error('새 파일 이름을 정하지 못했습니다.')
}
function folder(root,dir){
  const target=resolve(root,dir??'.')
  const rel=relative(resolve(root),target)
  check(!rel.startsWith('..')&&!isAbsolute(rel),'프로젝트 폴더 안에만 만들 수 있습니다.')
  check(!rel.split('/').some(x=>x.startsWith('.'))&&existsSync(target)&&realpathSync(target)===target,'폴더가 없습니다: '+(dir??'.'))
  return target
}
const cleanStem=s=>String(s).replace(/[\\/:*?"<>|\x00-\x1f]/g,'').trim().slice(0,80)||'새 문서'

function fill(spec,values){
  // {{필드}} slots in every string of the spec; unknown slots stay blank
  const walk=v=>typeof v==='string'?v.replace(/\{\{\s*([^}]+?)\s*\}\}/g,(_,k)=>values[k]??''):
    Array.isArray(v)?v.map(walk):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,walk(x)])):v
  return walk(spec)
}

export function templates(format){
  return listTemplates(format).map(t=>{
    const page=readTemplate(t.format,t.id)
    return {...t,fields:page.meta.fields??[]}
  })
}

/**
 * @param {{root:string, template?:string, blank?:string, values?:object, format?:string, name?:string, dir?:string, today?:Date}} request
 */
// What was made is remembered with its content, so it can be found and brought back later.
async function remember(root,made,request){
  try{
    const {record}=await import('./library.mjs')
    const {toMarkdown}=await import('./focus.mjs')
    const bytes=readFileSync(made.path)
    const ext=extname(made.path).slice(1).toLowerCase()
    const content=await toMarkdown(bytes,ext,{name:made.name,version:'처음'}).catch(()=>null)
    record(root,{path:made.path,action:'create',request,bytes,ext,version:0,content:content??undefined})
  }catch{}
  return made
}
export async function createFromBytes({root,dir,ext,bytes,name,request}){
  check(enabled(root),'이 프로젝트에서 documents 플러그인이 꺼져 있습니다.')
  const made={...writeNew(folder(root,dir),cleanStem(name??'새 문서'),ext,bytes),template:null}
  return remember(root,made,request)
}
export async function createDocument(request){
  const {bytes,ext,stem,template}=await prepareDocument(request)
  const made={...writeNew(folder(request.root,request.dir),stem,ext,bytes),template}
  return remember(request.root,made,made.template?'서식으로 새 문서: '+made.template+(Object.keys(request.values??{}).length?' · '+Object.keys(request.values).join(', '):''):'빈 문서')
}
export async function prepareDocument({root,template,blank,values={},format,name,dir,today=new Date()}){
  check(enabled(root),'이 프로젝트에서 documents 플러그인이 꺼져 있습니다.')
  folder(root,dir)
  if(blank){
    const ext=blank.toLowerCase()
    check(BLANK.includes(ext),'빈 문서는 '+BLANK.join(', ')+' 형식으로 만들 수 있습니다.')
    const {openSession}=await import('../gate/headless.mjs')
    const session=await openSession(null,ext)
    try{
      const {bytes}=await session.save()
      return {stem:cleanStem(name??'새 문서'),ext,bytes,template:null}
    }finally{session.close()}
  }
  check(template,'서식 이름이나 빈 문서 형식을 지정하세요.')
  check(values&&typeof values==='object'&&!Array.isArray(values),'값은 {"항목":"값"} 객체입니다.')
  const ext=(format??'hwp').toLowerCase()
  check(['hwp','hwpx'].includes(ext),'서식 문서는 hwp 또는 hwpx로 만들 수 있습니다.')
  const page=readTemplate('hwp',template)
  check(page||findTemplate(template),'서식을 찾지 못했습니다. qwen doc templates로 목록을 확인하세요.')
  let spec
  const builder=page?.meta.builder??template
  if(findTemplate(builder))spec=templateSpec(builder,values,today)
  else{
    const raw=page.manual.match(/```spec\n([\s\S]*?)\n```/)?.[1]
    check(raw,page.name+' 서식에 spec 블록이나 builder가 없습니다.')
    const known=page.meta.fields??[]
    const unknown=Object.keys(values).filter(k=>known.length&&!known.includes(k))
    check(!unknown.length,page.name+'에 없는 항목입니다: '+unknown.join(', ')+' · 사용 가능: '+known.join(', '))
    spec=fill(JSON.parse(raw),values)
  }
  const bytes=buildDocument(spec,{format:ext})
  const title=page?.name??findTemplate(builder).name
  return {stem:cleanStem(name??title),ext,bytes,template:title}
}
