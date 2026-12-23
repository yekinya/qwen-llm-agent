import {zipSync} from 'fflate'
import {XMLSerializer} from '@xmldom/xmldom'
import {archive,changedRange,check,utf8,xml} from './common.mjs'
import {convert} from './convert.mjs'
import {pdf} from './pdf.mjs'
import {wordGrid,mergeWord} from './word-grid.mjs'

const modern={doc:'docx',xls:'xlsx',ppt:'pptx',odt:'docx',ods:'xlsx',odp:'pptx',rtf:'docx'}
const nodes=(parent,name)=>Array.from(parent.getElementsByTagNameNS('*',name))
function setText(node,value){
  node.textContent=value
  if(/^\s|\s$/.test(value))node.setAttributeNS('http://www.w3.org/XML/1998/namespace','xml:space','preserve')
}
// Keep untouched runs and the original leading/trailing characters in their own styles.
function patchRuns(runs,before,after){
  const {start,count,value}=changedRange(before,after)
  let offset=0,inserted=false
  for(const node of runs){
    const chars=[...node.textContent],end=offset+chars.length
    if(end>start && offset<start+count || !inserted && start>=offset && start<=end){
      const left=chars.slice(0,Math.max(0,start-offset))
      const right=chars.slice(Math.max(0,start+count-offset))
      setText(node,left.join('')+(inserted?'':value)+right.join(''))
      inserted=true
    }
    offset=end
  }
  check(inserted)
}
function cellData(cell,strings){
  const type=cell.getAttribute('t')||'n'
  const val=nodes(cell,'v')[0],formula=nodes(cell,'f')[0]
  const value=val?.textContent||''
  if(formula)return {text:'='+formula.textContent+'  '+value,locked:true}
  if(type==='s'||type==='inlineStr'){
    const source=type==='s'?strings[Number(value)]:nodes(cell,'is')[0]
    check(source)
    const text=nodes(source,'t').map(n=>n.textContent).join('')
    return {text,apply(after){
      let inline=source
      if(type==='s'){
        // A shared string can be referenced by other cells. Copy its runs locally.
        inline=cell.ownerDocument.createElementNS(cell.namespaceURI,'is')
        for(const n of Array.from(source.childNodes))inline.appendChild(cell.ownerDocument.importNode(n,true))
        cell.replaceChild(inline,val)
        cell.setAttribute('t','inlineStr')
      }
      patchRuns(nodes(inline,'t'),text,after)
    }}
  }
  if(type==='n'&&val)return {text:value,apply(after){
    check(/^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(after)&&Number.isFinite(+after),'숫자 셀에는 숫자만 입력하세요.')
    val.textContent=after
  }}
  return {text:value,locked:true}
}
function unpack(data,ext){
  const files=archive(data)
  const read=key=>xml(utf8(files[key]))
  const strings=files['xl/sharedStrings.xml']?nodes(read('xl/sharedStrings.xml'),'si'):[]
  const pattern={docx:/^word\/(document|header\d+|footer\d+|footnotes|endnotes)\.xml$/,
    pptx:/^ppt\/slides\/slide\d+\.xml$/,xlsx:/^xl\/worksheets\/sheet\d+\.xml$/}[ext]
  const keys=Object.keys(files).filter(k=>pattern.test(k)).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}))
  check(keys.length,'문서의 본문을 찾을 수 없습니다.')
  const blocks=[],parts=new Map(),writers=new Map()
  for(const [index,key] of keys.entries()){
    const part=read(key)
    parts.set(key,part)
    const title=key.split('/').at(-1).split('.')[0]
    for(const [i,el] of nodes(part,ext==='xlsx'?'c':'p').entries()){
      let text,apply,locked,label,page
      if(ext==='xlsx'){
        const cell=cellData(el,strings)
        ;({text,apply,locked}=cell)
        label=title+' · '+el.getAttribute('r')
      }else{
        const runs=nodes(el,'t').filter(t=>{
          let parent=t.parentNode
          while(parent&&parent!==el&&parent.localName!=='p')parent=parent.parentNode
          return parent===el
        })
        text=runs.map(n=>n.textContent).join('')
        apply=after=>{
          if(!runs.length){
            const create=name=>part.createElementNS(el.namespaceURI,(el.prefix||'w')+':'+name)
            runs.push(el.appendChild(create('r')).appendChild(create('t')))
          }
          patchRuns(runs,text,after)
        }
        if(ext==='pptx')page=index
        label=(ext==='pptx'?(index+1)+'번 슬라이드':title==='document'?'본문':title)+' · '+(i+1)+'문단'
        locked=nodes(el,'fld').length>0||nodes(el,'fldChar').length>0
      }
      if(!text&&!(ext==='docx'&&el.parentNode?.localName==='tc'&&!nodes(el,'drawing').length))continue
      const id='O'+index+'.'+i
      blocks.push({id,label,text,page,locked:!!locked})
      writers.set(id,{key,apply})
      check(blocks.length<=50000,'편집 범위가 5만 개를 넘습니다.')
    }
  }
  let word
  if(ext==='docx'&&parts.has('word/document.xml')){
    const doc=parts.get('word/document.xml'),index=keys.indexOf('word/document.xml')
    const build=tree=>wordGrid(tree,new Map(nodes(tree,'p').map((p,i)=>[p,'O'+index+'.'+i])))
    const {addresses,tables}=build(doc)
    for(const b of blocks){
      const cell=addresses.get(b.id)
      if(cell)b.label+=' · '+(cell.row+1)+'행 '+(cell.col+1)+'열'
    }
    const grid=Array.from(tables.values()).flatMap(t=>t.cells.map(({tc,...c})=>c))
    word={layout:n=>({rows:n?[]:blocks,grid:n?[]:grid}),merge:grid.length?ids=>mergeWord(data,ids,build):null}
  }
  return {blocks,...word,encode(changes){
    const touched=new Set()
    for(const {id,after} of changes){
      const {key,apply}=writers.get(id)
      apply(after)
      touched.add(key)
    }
    for(const key of touched)files[key]=Buffer.from(new XMLSerializer().serializeToString(parts.get(key)))
    return Buffer.from(zipSync(files,{level:5}))
  }}
}
export function packageText(data,ext){
  const {blocks,layout,merge}=unpack(data,ext)
  // Never reuse a mutated XML tree after a failed validation.
  return {blocks,layout,merge,write:blocks.some(b=>!b.locked)?changes=>unpack(data,ext).encode(changes):null}
}

export async function office(data,ext){
  const output=modern[ext]||ext
  if(data[0]===80)archive(data,false)
  const result=await convert(data,ext,output===ext?['pdf']:['pdf',output])
  const preview=pdf(result.pdf,true)
  try{
    const {blocks,write,layout,merge}=packageText(result[output]||data,output)
    return {...preview,blocks,output,write,layout,merge,note:output!==ext?
      '편집 시 '+output.toUpperCase()+'로 변환 · 레이아웃과 수식을 확인하세요.':
      'Office 미리보기 · 글꼴에 따라 배치가 달라질 수 있습니다.'+(ext==='xlsx'?' 수식 셀은 읽기 전용입니다.':'')}
  }catch{
    // A successful render should still be viewable for unsupported XML features.
    preview.close()
    return {...pdf(result.pdf),write:null,note:'보기 전용 · 편집 가능한 본문 구조를 확인하지 못했습니다.'}
  }
}
