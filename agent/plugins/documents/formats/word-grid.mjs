import {zipSync} from 'fflate'
import {archive,check,xml,utf8} from './common.mjs'

const path='word/document.xml'
const children=(el,tag)=>Array.from(el?.childNodes??[]).filter(n=>n.localName===tag)
const child=(el,tag)=>children(el,tag)[0]
const all=(el,tag)=>Array.from(el.getElementsByTagNameNS('*',tag))
const value=(el,key)=>el?.getAttributeNS(el.namespaceURI,key)
const create=(el,tag)=>el.ownerDocument.createElementNS(el.namespaceURI,(el.prefix||'w')+':'+tag)
function property(el,tag,key,v){
  const node=child(el,tag)??el.appendChild(create(el,tag))
  node.setAttributeNS(el.namespaceURI,(el.prefix||'w')+':'+key,String(v))
}

// The editing surface receives only text and coordinates. Never mount OOXML
// nodes as HTML or expose the ZIP to the page.
export function wordGrid(part,ids){
  const tables=new Map(),addresses=new Map()
  for(const [index,table] of all(part,'tbl').entries()){
    if(table.parentNode?.localName!=='body'||all(table,'tbl').length)continue
    const name='word-'+index,cells=[]
    let supported=!['hMerge','gridBefore','gridAfter','tblPrChange','cellMerge'].some(k=>all(table,k).length)
    for(const [row,tr] of children(table,'tr').entries()){
      let col=0
      for(const tc of children(tr,'tc')){
        const props=child(tc,'tcPr'),span=Number(value(child(props,'gridSpan'),'val')??1)
        const vertical=child(props,'vMerge')
        const paragraphs=children(tc,'p'),keys=paragraphs.map(p=>ids.get(p))
        if(!Number.isInteger(span)||span<=0||span>512||!keys.length||keys.includes(undefined))supported=false
        if(vertical&&value(vertical,'val')!=='restart'){
          const parent=cells.find(c=>c.col===col&&c.row+c.rowSpan===row&&c.colSpan===span)
          if(!parent||all(tc,'t').some(t=>t.textContent))supported=false
          else parent.rowSpan++
        }else cells.push({id:keys[0],table:name,row,col,rowSpan:1,colSpan:span,keys,tc})
        col+=span
      }
    }
    if(!supported)continue
    tables.set(name,{table,cells})
    for(const c of cells)for(const id of c.keys)addresses.set(id,c)
  }
  return {tables,addresses}
}

export function mergeWord(data,selection,build){
  check(Array.isArray(selection)&&selection.length>=2&&selection.length<=1000&&new Set(selection).size===selection.length,
    '같은 표에서 인접한 셀을 선택하세요.')
  const files=archive(data),part=xml(utf8(files[path]))
  const {addresses,tables}=build(part)
  const chosen=selection.map(id=>addresses.get(id))
  check(chosen.every(c=>c&&c.table===chosen[0].table&&c.id&&selection.includes(c.id)),'같은 표의 셀을 선택하세요.')
  const {table,cells}=tables.get(chosen[0].table)
  check(cells.every(c=>c.rowSpan===1&&c.colSpan===1),'이미 병합된 Word 표는 추가 병합을 지원하지 않습니다.')
  chosen.sort((a,b)=>a.row-b.row||a.col-b.col)
  const top=chosen[0],end=chosen.at(-1),span=end.col-top.col+1
  check(new Set(chosen).size===chosen.length&&chosen.length===span*(end.row-top.row+1)&&
    chosen.every(c=>c.col>=top.col&&c.col<=end.col),'직사각형 범위를 선택하세요.')
  const texts=el=>all(el,'t').map(t=>t.textContent).filter(Boolean).sort()
  const before=JSON.stringify(texts(part))
  for(const c of chosen.slice(1)){
    for(const p of children(c.tc,'p'))top.tc.appendChild(p)
    if(c.col===top.col)c.tc.appendChild(create(c.tc,'p'))
    else c.tc.parentNode.removeChild(c.tc)
  }
  const widths=children(child(table,'tblGrid'),'gridCol').slice(top.col,end.col+1).map(c=>Number(value(c,'w')))
  for(const c of chosen.filter(c=>c.col===top.col)){
    const props=child(c.tc,'tcPr')??c.tc.insertBefore(create(c.tc,'tcPr'),c.tc.firstChild)
    if(widths.length===span&&widths.every(w=>w>0)){
      property(props,'tcW','w',widths.reduce((s,w)=>s+w,0))
      property(props,'tcW','type','dxa')
    }
    if(span>1)property(props,'gridSpan','val',span)
    if(end.row!==top.row)property(props,'vMerge','val',c===top?'restart':'continue')
  }
  check(JSON.stringify(texts(part))===before,'글이 누락되어 합치지 않았습니다.')
  files[path]=Buffer.from(part.toString())
  return {bytes:Buffer.from(zipSync(files)),page:0,verify(next){
    const merged=next.layout(0).grid?.find(c=>c.table===top.table&&c.row===top.row&&c.col===top.col)
    check(merged?.colSpan===span&&merged?.rowSpan===end.row-top.row+1,'합친 Word 표의 구조를 확인하세요.')
    next.render(0)
  }}
}
