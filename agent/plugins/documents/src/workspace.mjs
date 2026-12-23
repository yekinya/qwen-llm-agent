import {basename,dirname,extname,isAbsolute,join,relative,resolve,sep} from 'node:path'
import {constants,existsSync,realpathSync,readFileSync,openSync,closeSync,fstatSync,writeFileSync,fsyncSync,unlinkSync} from 'node:fs'
import {createHash} from 'node:crypto'
import formats from '../formats.json' with {type:'json'}

export const extensions=Object.values(formats).flat()
export const digest=data=>createHash('sha256').update(data).digest('hex')
export const requireThat=(ok,reason)=>{if(!ok)throw Error(reason)}
export function enabled(root){
  const profile=join(root,'.agent/cli/profile.json')
  if(!existsSync(profile))return true
  try{return !JSON.parse(readFileSync(profile,'utf8')).disabledPlugins?.includes('documents')}catch{return false}
}
export function locate(root,file){
  root=realpathSync(root)
  requireThat(typeof file==='string'&&file.length>0&&!/[\x00-\x1f\x7f]/.test(file),'파일 경로를 확인하세요.')
  const path=resolve(root,file),name=relative(root,path)
  requireThat(name&&!isAbsolute(name)&&!name.split(sep).some(part=>part.startsWith('.'))&&
    realpathSync(path)===path,'작업 폴더의 일반 파일만 열 수 있습니다. 숨김 경로와 링크는 제외됩니다.')
  const ext=extname(name).slice(1).toLowerCase()
  requireThat(extensions.includes(ext),'지원하지 않는 문서 형식입니다.')
  return {path,ext,name:basename(name)}
}
export function read(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const st=fstatSync(fd)
    requireThat(st.isFile()&&st.nlink===1&&st.size<=32*1024*1024,'32MB 이내의 링크 없는 일반 파일이 필요합니다.')
    return readFileSync(fd)
  }finally{closeSync(fd)}
}
export function saveNew(root,source,ext,data,tag='수정본'){
  locate(root,source)
  const stem=basename(source,extname(source))
  const base=tag===null?stem:stem.replace(/-수정본-\d+$/,'')
  for(let i=tag===null?0:1;i<=999;i++){
    const name=base+(i?'-'+(tag??'변환본')+'-'+String(i).padStart(2,'0'):'')+'.'+ext
    const path=join(dirname(source),name)
    let fd
    try{fd=openSync(path,'wx',0o600)}catch(e){if(e.code==='EEXIST')continue;throw e}
    try{writeFileSync(fd,data);fsyncSync(fd)}
    catch(e){unlinkSync(path);throw e}
    finally{closeSync(fd)}
    return {name,path,ext}
  }
  throw Error('수정본 이름을 할당할 수 없습니다.')
}
export async function parse(data,ext){
  requireThat(data.length<=32*1024*1024,'문서 크기가 32MB를 넘습니다.')
  const kind=Object.keys(formats).find(key=>formats[key].includes(ext))
  let doc
  if(kind==='text')doc=(await import('../formats/text.mjs')).textFile(data,ext)
  if(kind==='pdf')doc=(await import('../formats/pdf.mjs')).pdf(data)
  if(kind==='hangul')doc=(await import('../formats/hangul.mjs')).hangul(data,ext)
  if(kind==='office')doc=await (await import('../formats/office.mjs')).office(data,ext)
  requireThat(doc,'문서를 읽을 수 없습니다.')
  return doc
}
