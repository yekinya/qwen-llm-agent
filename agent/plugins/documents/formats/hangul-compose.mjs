import {HwpDocument} from './rhwp.mjs'
import {check,image,validatePages} from './common.mjs'
import {paragraphChanges} from './hangul-changes.mjs'
import {editLayout,paragraphLines} from './hangul-layout.mjs'

export function applyParagraphs(doc,locations,edits){
  for(const {id,before,after,align} of edits){
    const {args}=locations.get(id),suffix=args.length===2?'':'InCellByPath'
    function replace(start,count,value){
      // Insert while the old run still exists. Inserting at its trailing
      // edge inherits the selected text's style, even at a style boundary.
      if(value)check(JSON.parse(doc['insertText'+suffix](...args,start+count,value)).ok)
      if(count)check(JSON.parse(doc['deleteText'+suffix](...args,start,count)).ok)
    }
    for(const {start,count,value} of paragraphChanges(before,after)){
      if(!count||!value){replace(start,count,value);continue}
      const runs=JSON.parse(doc['getCharShapeRuns'+suffix](...args,start,start+count))
      if(runs.length<2){replace(start,count,value);continue}
      const chars=[...value]
      for(const {startOffset:a,endOffset:b} of runs.reverse()){
        replace(a,b-a,chars.slice(a-start,b===start+count?undefined:b-start).join(''))
      }
    }
    if(align)check(JSON.parse(doc['applyParaFormat'+suffix](...args,JSON.stringify({alignment:align}))).ok)
  }
}

function alignment(doc,args){
  return JSON.parse(args.length===2?doc.getParaPropertiesAt(...args):doc.getCellParaPropertiesAtByPath(...args)).alignment
}

// Keep the read-only original and one unsaved layout. A cancelled edit
// always returns to the original engine, including its original line caches.
export function composer(original,{blocks,locations},encode){
  const byId=new Map(blocks.map(b=>[b.id,b]))
  let draft,stamp
  function clear(){
    draft?.free()
    draft=stamp=undefined
  }
  function typeset(edits){
    if(!edits.length){clear();return original}
    const key=JSON.stringify(edits)
    if(draft&&key===stamp)return draft
    clear()
    // Reopen the patched bytes. An in-place edit invalidates unrelated line
    // caches in rhwp and can shift untouched rows until the next reload.
    draft=new HwpDocument(encode(edits,{draft:true}))
    stamp=key
    return draft
  }
  function compose(edits,pages,focus){
    const doc=typeset(edits)
    const count=validatePages(doc.pageCount())
    const frames=pages.filter(n=>n<count).map(n=>({
      n,src:image('svg+xml',doc.renderPageSvg(n)),...editLayout(doc,n)
    }))
    if(!focus)return {frames,count}
    let {id,start,end}=focus
    if(focus.point){
      const {n,x,y}=focus.point
      check(Number.isInteger(n)&&n>=0&&n<count&&Number.isFinite(x)&&Number.isFinite(y)&&x>=0&&x<=1&&y>=0&&y<=1)
      const {width,height}=JSON.parse(doc.getPageInfo(n))
      const pos=JSON.parse(doc.hitTest(n,width*x,height*y))
      id='H'+[pos.sectionIndex,pos.parentParaIndex??pos.paragraphIndex,
        ...(pos.cellPath??[]).flatMap(c=>[c.controlIndex,c.cellIndex,c.cellParaIndex])].join('.')
      start=end=pos.charOffset
    }
    const b=byId.get(id)
    if(!b)return {frames,count}
    const {args}=locations.get(id)
    const text=edits.find(e=>e.id===id)?.after??b.text
    const length=[...text].length
    check(Number.isInteger(start)&&Number.isInteger(end)&&start>=0&&end>=0)
    start=Math.min(start,length)
    end=Math.min(end,length)
    const cell=args.length===3
    const p=cell?JSON.parse(args[2]).at(-1).cellParaIndex:args[1]
    const cursor=i=>JSON.parse(cell?doc.getCursorRectByPath(...args,i):doc.getCursorRect(...args,i))
    const caret=cursor(end)
    let lines
    if(focus.lines){
      const first=cursor(0).pageIndex,last=cursor(length).pageIndex
      lines=paragraphLines(doc,id,first,last)
    }
    const a=Math.min(start,end),z=Math.max(start,end)
    const rects=a===z?[]:JSON.parse(cell?doc.getSelectionRectsInCellByPath(...args,p,a,p,z):
      doc.getSelectionRects(args[0],p,a,p,z))
    function project(box){
      const n=box.pageIndex,{width,height}=JSON.parse(doc.getPageInfo(n))
      return {n,x:box.x/width,y:box.y/height,w:(box.width??0)/width,h:box.height/height}
    }
    return {frames,count,selection:{id,label:b.label,before:b.text,text,start,end,lines,
      align:alignment(doc,args),baseAlign:alignment(original,args),caret:project(caret),rects:rects.map(project)}}
  }
  return {compose,clear,alignment:id=>alignment(original,locations.get(id).args)}
}
