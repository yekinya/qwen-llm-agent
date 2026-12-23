import {preview} from './hangul-preview.mjs'
import {zipSync} from 'fflate'
import {archive,check,utf8,xml} from './common.mjs'
import {paragraphChanges} from './hangul-changes.mjs'

const children=(root,tag)=>Array.from(root?.childNodes??[]).filter(e=>e.nodeType===1&&e.localName===tag)
const first=(root,tag)=>children(root,tag)[0]
const part=(files,key)=>xml(utf8(files[key]))
const encode=node=>Buffer.from(node.toString(),'utf8')

// Index the OPF spine in reading order. Ignore non-section entries such as
// header.xml. A mismatched engine / package address must never be guessed.
function sectionKeys(files){
  const container=part(files,'META-INF/container.xml')
  const paths=children(first(container.documentElement,'rootfiles'),'rootfile')
  const hpf=paths.map(p=>p.getAttribute('full-path')).find(p=>p?.endsWith('.hpf'))
  check(hpf&&files[hpf],'HWPX 패키지 경로가 없습니다.')
  const pkg=part(files,hpf).documentElement
  const byId=new Map(children(first(pkg,'manifest'),'item').map(e=>[e.getAttribute('id'),e.getAttribute('href')]))
  const keys=children(first(pkg,'spine'),'itemref').map(ref=>byId.get(ref.getAttribute('idref')))
    .filter(path=>/(^|\/)section\d+\.xml$/i.test(path))
    .map(path=>files[path]?path:hpf.slice(0,hpf.lastIndexOf('/')+1)+path)
  check(keys.length>0&&new Set(keys).size===keys.length&&keys.every(k=>files[k]),'HWPX 구역 목록이 잘못되었습니다.')
  return keys
}

export function openHwpx(data){
  const files=archive(data,true,{hangul:true})
  check(files.mimetype&&utf8(files.mimetype).trim()==='application/hwp+zip','HWPX 패키지 형식을 확인하세요.')
  if(files['META-INF/manifest.xml']&&/encryption-data/i.test(utf8(files['META-INF/manifest.xml'])))
    return {reason:'암호화된 HWPX 구성 요소가 있습니다.'}
  const header=Buffer.from(files['Scripts/headerScripts']??[]).toString('utf16le').trim()
  // A new Hancom file may carry this inert boilerplate. Never run scripts.
  const custom=files['Scripts/sourceScripts']?.length||
    (header&&!/^var Documents = XHwpDocuments;\s*var Document = Documents\.Active_XHwpDocument;$/.test(header))
  if(custom)return {reason:'사용자 스크립트가 포함되어 있습니다.'}
  try{return {files,keys:sectionKeys(files)}}
  catch(e){return {reason:e.message}}
}

function paragraph(section,{p,xmlPath}){
  let node=children(section.documentElement,'p')[p]
  for(const {ordinal,row,col,i} of xmlPath){
    const table=children(node,'run').flatMap(run=>children(run,'tbl'))[ordinal]
    const cells=children(table,'tr').flatMap(tr=>children(tr,'tc')).filter(tc=>{
      const addr=first(tc,'cellAddr')
      return addr&&addr.getAttribute('rowAddr')===String(row)&&addr.getAttribute('colAddr')===String(col)
    })
    check(cells.length===1,'HWPX 표 셀의 좌표를 확인할 수 없습니다.')
    node=children(first(cells[0],'subList'),'p')[i]
  }
  check(node,'HWPX 원문 문단을 찾을 수 없습니다.')
  return node
}

// Replace only text nodes in the selected paragraph. Never flatten a run,
// which can also own fields, drawings, tables or embedded control characters.
function editParagraph(node,{before,after}){
  const runs=children(node,'run')
  const text=runs.flatMap(run=>children(run,'t'))
  if(!text.length&&before===''&&runs.length){
    const run=runs.at(-1)
    const t=node.ownerDocument.createElementNS(run.namespaceURI,(run.prefix?run.prefix+':':'')+'t')
    run.appendChild(t)
    text.push(t)
  }
  const nodes=[]
  for(const t of text){
    if(!t.firstChild)t.appendChild(node.ownerDocument.createTextNode(''))
    for(const child of Array.from(t.childNodes)){
      if(child.nodeType===3||child.nodeType===4)nodes.push(child)
      else check(child.nodeType===8,'특수 문자가 있는 문단의 위치를 확정할 수 없습니다.')
    }
  }
  check(nodes.length&&nodes.map(n=>n.data).join('')===before,'HWPX 문단 원문과 편집 위치가 다릅니다.')
  for(const change of paragraphChanges(before,after))replaceSpan(nodes,change)
  check(nodes.map(n=>n.data).join('')===after,'HWPX 글자 위치 변환 실패')
  // A single segment at textpos=0 also carries the original baseline.
  // Removing it recenters other paragraphs in vertically aligned cells.
  // Only multiline caches contain offsets into the changed text.
  for(const cache of children(node,'linesegarray')){
    const lines=children(cache,'lineseg')
    if(lines.length!==1||lines[0].getAttribute('textpos')!=='0')node.removeChild(cache)
  }
}

function replaceSpan(nodes,{start,count,value}){
  const replacement=[...value]
  let cursor=0,placed=false
  for(const n of nodes){
    const chars=[...n.data],end=cursor+chars.length
    const left=Math.max(0,start-cursor),right=Math.min(chars.length,start+count-cursor)
    if(right>left||(!count&&!placed&&start>=cursor&&start<=end)){
      const chunk=replacement.splice(0,end>=start+count?replacement.length:right-left)
      n.data=chars.slice(0,left).join('')+chunk.join('')+chars.slice(right).join('')
      placed=true
    }
    cursor=end
    if(placed&&end>=start+count)break
  }
  check(placed,'HWPX 글자 위치 변환 실패')
}

export function writeHwpx({keys,files},changes,locations,report,{draft=false}={}){
  const parts=new Map()
  for(const change of changes){
    const location=locations.get(change.id),key=keys[location.s]
    check(key,'HWPX 구역을 찾을 수 없습니다.')
    if(!parts.has(key))parts.set(key,part(files,key))
    const p=paragraph(parts.get(key),location)
    if(change.before!==change.after)editParagraph(p,change)
    if(change.align){
      const path=Object.keys(files).find(k=>/(^|\/)header\.xml$/i.test(k))
      check(path,'HWPX 머리말 파일을 찾지 못했습니다.')
      if(!parts.has(path))parts.set(path,part(files,path))
      const props=parts.get(path).getElementsByTagNameNS('*','paraProperties')[0]
      const shapes=children(props,'paraPr')
      const base=shapes.find(c=>c.getAttribute('id')===p.getAttribute('paraPrIDRef'))
      check(first(base,'align'),'HWPX 문단 정렬 정보를 확인하세요.')
      const copy=base.cloneNode(true)
      const id=String(shapes.reduce((max,c)=>Math.max(max,Number(c.getAttribute('id'))),-1)+1)
      copy.setAttribute('id',id)
      first(copy,'align').setAttribute('horizontal',change.align.toUpperCase())
      props.appendChild(copy)
      props.setAttribute('itemCnt',String(shapes.length+1))
      p.setAttribute('paraPrIDRef',id)
    }
  }
  if(draft)return Buffer.from(zipSync({...files,...Object.fromEntries(
    Array.from(parts,([path,tree])=>[path,encode(tree)]))},{level:0}))
  return pack(files,parts,report)
}

export async function mergeHwpx({keys,files},{s,p,ordinal,targets,row,col,rowSpan,colSpan}){
  const key=keys[s],tree=part(files,key)
  const table=children(paragraph(tree,{p,xmlPath:[]}),'run').flatMap(r=>children(r,'tbl'))[ordinal]
  const cells=children(table,'tr').flatMap(tr=>children(tr,'tc'))
  let base,width=0,height=0
  for(const target of targets){
    const cell=cells.find(c=>{
      const addr=first(c,'cellAddr')
      return +addr.getAttribute('rowAddr')===target.row&&+addr.getAttribute('colAddr')===target.col
    })
    check(cell,'병합할 셀을 찾지 못했습니다.')
    const size=first(cell,'cellSz')
    if(target.row===row)width+=Number(size.getAttribute('width'))
    if(target.col===col)height+=Number(size.getAttribute('height'))
    if(!base){base=cell;continue}
    for(const para of children(first(cell,'subList'),'p'))first(base,'subList').appendChild(para)
    cell.parentNode.removeChild(cell)
  }
  check(width>0&&height>0,'셀 크기를 확인하세요.')
  for(const [attr,value] of Object.entries({rowSpan,colSpan}))first(base,'cellSpan').setAttribute(attr,String(value))
  for(const [attr,value] of Object.entries({width,height}))first(base,'cellSz').setAttribute(attr,String(value))
  return pack(files,new Map([[key,tree]]),[])
}

async function pack(files,parts,report){
  const output={mimetype:[files.mimetype,{level:0}]}
  for(const [key,bytes] of Object.entries(files)){
    if(key==='mimetype')continue
    output[key]=parts.has(key)?encode(parts.get(key)):bytes
  }
  const picture='Preview/PrvImage.png',text='Preview/PrvText.txt'
  if(files[picture]||files[text]){
    const rendered=await preview(zipSync(output),!!files[picture])
    if(files[text])output[text]=Buffer.from(rendered.text)
    if(rendered.png)output[picture]=rendered.png
    else if(files[picture]){
      delete output[picture]
      report.push('미리보기 그림을 만들지 못해 이전 그림을 제외했습니다.')
    }
  }
  return Buffer.from(zipSync(output))
}
