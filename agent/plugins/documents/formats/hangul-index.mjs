import {check} from './common.mjs'

// getControls().para counts paragraphs across ALL sections. Only the control
// codes API supplies the section-relative paragraph and enclosing cell path.
const tablePath=(prefix,controlIndex)=>JSON.stringify([...prefix,{controlIndex}])
const address=(s,p,path)=>'H'+[s,p,...path.flatMap(c=>[c.controlIndex,c.cellIndex,c.cellParaIndex])].join('.')
const description=(s,p)=>`${s+1}구역 ${p+1}문단`

function pageOf(doc,args){
  try{return JSON.parse(args.length===2?doc.getCursorRect(...args,0):doc.getCursorRectByPath(...args,0)).pageIndex}
  catch{return undefined} // A caret may be absent for hidden text.
}

export function indexHangul(doc){
  const blocks=[],locations=new Map(),structure=[],issues=[]
  function attempt(name,read){
    try{read()}
    catch(e){issues.push(name+' · '+String(e?.message??e).slice(0,140))}
  }
  function add(s,p,path,label,xmlPath=[]){
    const id=address(s,p,path)
    check(!locations.has(id),'편집 위치 중복')
    const args=path.length?[s,p,JSON.stringify(path)]:[s,p]
    const text=path.length?doc.getTextInCellByPath(...args,0,doc.getCellParagraphLengthByPath(...args)):
      doc.getTextRange(s,p,0,doc.getParagraphLength(s,p))
    locations.set(id,{s,p,args,xmlPath})
    blocks.push({id,label,text,page:pageOf(doc,args)})
  }
  const sections=doc.getSectionCount()
  structure.push(sections)
  for(let s=0;s<sections;s++){
    const size=doc.getParagraphCount(s)
    structure.push(size)
    for(let p=0;p<size;p++){
      const label=description(s,p)
      attempt(label,()=>add(s,p,[],label))
    }
  }
  let tables=[]
  attempt('표 위치',()=>{tables=JSON.parse(doc.getControlCodes('["표"]'))})
  const ordinals=new Map()
  for(const {section:s,para:p,path,control} of tables){
    // Captions, headers and shapes have different address spaces.
    if(!path.every(c=>c.area==='cell'))continue
    const prefix=path.map(({controlIndex,cellIndex,cellParaIndex})=>({controlIndex,cellIndex,cellParaIndex}))
    const parent=address(s,p,prefix)
    const ordinal=ordinals.get(parent)??0
    ordinals.set(parent,ordinal+1)
    const label=description(s,p)+' · 표 '+(ordinal+1)
    attempt(label,()=>{
      const base=locations.get(parent)
      check(base,'상위 셀 위치 미확인')
      const dimensions=JSON.parse(doc.getTableDimensionsByPath(s,p,tablePath(prefix,control)))
      const {cellCount,rowCount,colCount}=dimensions
      check(Number.isInteger(cellCount)&&cellCount>=0&&cellCount<=100000,'셀 수 확인 필요')
      structure.push([parent,control,rowCount,colCount,cellCount])
      for(let cellIndex=0;cellIndex<cellCount;cellIndex++){
        const pathAt=cellParaIndex=>[...prefix,{controlIndex:control,cellIndex,cellParaIndex}]
        const at=[s,p,JSON.stringify(pathAt(0))]
        const {row,col,rowSpan,colSpan}=JSON.parse(doc.getCellInfoByPath(...at))
        const size=doc.getCellParagraphCountByPath(...at)
        structure.push([row,col,rowSpan,colSpan,size])
        for(let i=0;i<size;i++){
          const xmlPath=[...base.xmlPath,{ordinal,row,col,i}]
          const route=xmlPath.map(c=>`표 ${c.ordinal+1} · ${c.row+1}행 ${c.col+1}열 · ${c.i+1}문단`).join(' / ')
          add(s,p,pathAt(i),description(s,p)+' / '+route,xmlPath)
        }
      }
    })
  }
  return {blocks,locations,structure:JSON.stringify(structure),issues}
}
