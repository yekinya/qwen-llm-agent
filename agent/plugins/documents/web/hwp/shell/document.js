// Body controls use a document-wide paragraph number. For nested tables use
// the plugin's own numbering (list_tables includes children after each parent).
function tables(doc,plugins){
  const controls=JSON.parse(doc.getControls()).filter(c=>c.ctrlId==='tbl')
  if(controls.some(c=>c.list!==0))return plugins.invoke('ieum-agent','documentProfile',[]).tables.map(t=>t.anchor)
  let section=0,start=0
  return controls.map(({para,controlIndex})=>{
    while(para>=start+doc.getParagraphCount(section))start+=doc.getParagraphCount(section++)
    return {section,para:para-start,path:[{controlIndex,cellIndex:0,cellParaIndex:0}]}
  })
}
const cellPath=(path,cellIndex,cellParaIndex=0)=>[...path.slice(0,-1),{controlIndex:path.at(-1).controlIndex,cellIndex,cellParaIndex}]
const tableKey=(sec,para,path)=>JSON.stringify([sec,para,cellPath(path,0)])
const cellKey=(sec,para,path)=>JSON.stringify([sec,para,cellPath(path,path.at(-1).cellIndex)])
const shapeAt=(doc,{sec,para,path,offset=0})=>JSON.parse(path?.length?
  doc.getCellCharPropertiesAtByPath(sec,para,JSON.stringify(path),offset):doc.getCharPropertiesAt(sec,para,offset))

// getPageTextLayout reports the model runs actually drawn on this zero-based
// page. Unlike a paragraph's start page it also covers split paragraphs/tables.
// Fold runs by paragraph or cell, keeping only the text on this page.
export function pageElements(doc,index,plugins=window.rhwpStudio.plugins){
  const groups=new Map()
  for(const r of JSON.parse(doc.getPageTextLayout(index)).runs){
    if(!r.text||!Number.isInteger(r.secIdx)||!Number.isInteger(r.paraIdx))continue
    const {secIdx:sec,cellPath:path}=r,para=r.parentParaIdx??r.paraIdx
    const key=path?.length?cellKey(sec,para,path):`p${sec}.${para}`
    const line=path?.at(-1).cellParaIndex
    if(!groups.has(key))groups.set(key,{sec,para,path,offset:r.charStart,x:r.x,y:r.y,text:'',last:line})
    const g=groups.get(key)
    g.text+=(g.last!==line?' ':'')+r.text
    g.last=line
  }
  const elements=[]
  let numbers
  for(const g of [...groups.values()].sort((a,b)=>a.y-b.y||a.x-b.x)){
    if(elements.length===60)break
    if(!g.text.trim())continue
    const {sec,para,path,x,y,text}=g
    let id=`p${sec}.${para}`,kind='문단',props
    if(path?.length){
      numbers??=new Map(tables(doc,plugins).map((t,i)=>[tableKey(t.section,t.para,t.path),i+1]))
      const n=numbers.get(tableKey(sec,para,path))
      if(!n)continue // text boxes also use a cell path
      const json=JSON.stringify(path)
      const {row,col}=JSON.parse(doc.getCellInfoByPath(sec,para,json))
      id=`t${n}[${row+1},${col+1}]`
      kind='표 칸'
      props=doc.getCellParaPropertiesAtByPath(sec,para,json)
    }else props=doc.getParaPropertiesAt(sec,para)
    const {fontFamily,fontSize,bold,italic}=shapeAt(doc,g)
    elements.push({id,kind,x,y,text,font:fontFamily,size:fontSize/100,bold,italic,align:JSON.parse(props).alignment})
  }
  return elements
}

function paragraphShape(doc,{sec,para,offset}){
  const style=JSON.parse(doc.getStyleAt(sec,para)).id
  let previous
  for(let s=sec;s>=0;s--){
    for(let k=(s===sec?para:doc.getParagraphCount(s))-1;k>=0;k--){
      previous??={sec:s,para:k}
      const length=doc.getParagraphLength(s,k)
      if(length&&JSON.parse(doc.getStyleAt(s,k)).id===style&&doc.getTextRange(s,k,0,length).trim())
        return shapeAt(doc,{sec:s,para:k})
    }
  }
  return shapeAt(doc,previous??{sec,para,offset})
}

function gridOf(doc,{sec,para,path}){
  const {cellCount}=JSON.parse(doc.getTableDimensionsByPath(sec,para,JSON.stringify(path)))
  return Array.from({length:cellCount},(_,i)=>{
    const at=cellPath(path,i)
    return {sec,para,path:at,...JSON.parse(doc.getCellInfoByPath(sec,para,JSON.stringify(at)))}
  })
}
function peerShape(doc,grid,target){
  const {sec,para,row,col}=target
  const column=grid.filter(c=>c!==target&&c.col===col).sort((a,b)=>Math.abs(a.row-row)-Math.abs(b.row-row)||b.row-a.row)
  // The leftmost cell is normally the row label, not a value.
  const values=grid.filter(c=>c!==target&&c.row===row&&c.col>0).sort((a,b)=>Math.abs(a.col-col)-Math.abs(b.col-col))
  for(const c of [...column,...values]){
    const count=doc.getCellParagraphCountByPath(sec,para,JSON.stringify(c.path))
    for(let k=0;k<count;k++){
      const path=cellPath(c.path,c.path.at(-1).cellIndex,k),json=JSON.stringify(path)
      const len=doc.getCellParagraphLengthByPath(sec,para,json)
      if(len&&doc.getTextInCellByPath(sec,para,json,0,len).trim())return shapeAt(doc,{sec,para,path})
    }
  }
  return shapeAt(doc,target)
}

// Plan fills before writing: two empty cells filled together must not serve as
// each other's examples, and overwriting can erase the original first shape.
function planFill(doc,plugins,[number,cells]){
  const {section:sec,para,path}=tables(doc,plugins)[number-1]
  const grid=gridOf(doc,{sec,para,path})
  return cells.map(({row,col,text})=>{
    const target=grid.find(c=>c.row<row&&row<=c.row+c.rowSpan&&c.col<col&&col<=c.col+c.colSpan)
    return {target,shape:peerShape(doc,grid,target),text}
  })
}
function fillRanges(doc,plan){
  const fields=new Map()
  for(const field of JSON.parse(doc.getFieldList())){
    const at=field.location
    if(field.fieldType!=='clickhere'||!at?.path?.length)continue
    const path=at.path.map(c=>({controlIndex:c.controlIndex,cellIndex:c.cellIndex,cellParaIndex:c.paraIndex}))
    fields.set(cellKey(at.sectionIndex,at.paraIndex,path),{path,offset:field.startCharIdx,length:field.endCharIdx-field.startCharIdx})
  }
  return plan.flatMap(({target:{sec,para,path},shape,text})=>{
    const field=fields.get(cellKey(sec,para,path))
    if(field)return [{sec,para,...field,shape}]
    return text.split(/\r?\n/).map((line,k)=>({sec,para,path:cellPath(path,path.at(-1).cellIndex,k),
      offset:0,length:[...line].length,shape}))
  })
}

function writtenRanges(method,args,result){
  const shifted=new Map()
  return (result.marks??result.segments??[result.place]).map((place,i)=>{
    const text=method==='insertParagraphs'?args[3][i]:method==='replaceSelection'?args[1][i]:args[1]
    const length=[...text].length
    const r={...place,length}
    // replaceAllText shifts later marks by JS string length. rhwp offsets
    // count Unicode scalars, including a supplementary character only once.
    if(method==='replaceAllText'&&text.length!==length){
      const key=JSON.stringify([r.sec,r.para,r.path])
      const extra=shifted.get(key)??0
      r.offset-=extra
      shifted.set(key,extra+text.length-length)
    }
    return r
  })
}

function applyShape(doc,range,shape){
  const {sec,para,path,offset,length}=range
  const {fontFamily:fontName,fontFamilies,fontSize,bold,italic,textColor}=shape
  // Preserve separate Korean, Latin and other language slots when they differ.
  const face=fontFamilies?.some(n=>n!==fontName)?
    {fontIds:fontFamilies.map((n,i)=>doc.findOrCreateFontIdForLang(i,n))}:{fontName}
  const format=JSON.stringify({...face,fontSize,bold,italic,textColor})
  const result=path?.length?doc.applyCharFormatInCellByPath(sec,para,JSON.stringify(path),offset,offset+length,format):
    doc.applyCharFormat(sec,para,offset,offset+length,format)
  const actual=shapeAt(doc,range)
  if(!JSON.parse(result).ok||['fontFamily','fontSize','bold','italic','textColor'].some(k=>actual[k]!==shape[k])||
    fontFamilies?.some((n,i)=>actual.fontFamilies?.[i]!==n))
    throw Error('글자 모양을 확인하지 못했습니다.')
  return fontName+' '+fontSize/100+'pt'
}

// settled runs after the plugin has resolved the exact edited ranges but still
// inside its transaction. Keep the callback in the frame (SDK messages cannot
// clone functions) so typing and formatting make just one undo/redo step.
export function writeHwp(method,args,plugins=window.rhwpStudio.plugins){
  const host=plugins.loaded.get('ieum-agent').facade
  const applied=new Set()
  let plan,settled=false
  function failure(e){
    const missing=e.message?.match(/(\w+) is not a function/)?.[1]
    applied.add(missing?`적용 실패(${missing} API 없음)`:'적용 실패(대상 범위 또는 서식을 확인하세요)')
  }
  if(method==='fillCells'){
    try{plan=host.read(d=>planFill(d,plugins,args))}catch(e){failure(e)}
  }
  function finish(result){
    settled=true
    if(!result.ok||method==='fillCells'&&!plan)return result
    try{
      host.read(doc=>{
        const ranges=plan?fillRanges(doc,plan):writtenRanges(method,args,result)
        const grids=new Map()
        for(const r of ranges){
          if(!r.length)continue
          let shape=r.shape
          if(!shape&&r.path?.length){
            const key=tableKey(r.sec,r.para,r.path)
            if(!grids.has(key))grids.set(key,gridOf(doc,r))
            const grid=grids.get(key)
            shape=peerShape(doc,grid,grid[r.path.at(-1).cellIndex])
          }
          applied.add(applyShape(doc,r,shape??paragraphShape(doc,r)))
        }
      })
    }catch(e){failure(e)}
    return result
  }
  const count={fillCells:3,fillField:2,insertParagraphs:4,replaceText:3,replaceAllText:2,replaceSelection:2}[method]
  args[count]={...args[count],settled:finish}
  const result=plugins.invoke('ieum-agent',method,args)
  if(!settled)applied.add('적용 실패(편집기의 settled 콜백을 사용할 수 없습니다)')
  return {result,note:[...applied].join(', ')}
}
