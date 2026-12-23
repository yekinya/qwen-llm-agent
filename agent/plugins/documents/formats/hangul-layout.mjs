import {check} from './common.mjs'

const normalize=text=>text.replace(/\s/gu,'').normalize('NFC')
const idOf=r=>'H'+[r.secIdx,r.parentParaIdx??r.paraIdx,...(r.cellPath??[]).flatMap(
  c=>[c.controlIndex,c.cellIndex,c.cellParaIndex])].join('.')
const tableKey=(r,p)=>[p,r.secIdx,r.type==='table'?r.paraIdx:r.parentParaIdx,r.controlIdx].join('/')
const edges=box=>[box.x,box.y,box.x+box.w,box.y+box.h]

// A soft wrap has two screen positions for one character offset. Preserve
// both, including actual glyph advances (justification, spacing, mixed fonts).
export function paragraphLines(doc,id,first,last){
  const lines=[]
  for(let n=first;n<=last;n++){
    const {width,height}=JSON.parse(doc.getPageInfo(n))
    const runs=JSON.parse(doc.getPageTextLayout(n)).runs
      .filter(r=>r.text&&idOf(r)===id&&r.charX?.length>1)
      .sort((a,b)=>a.charStart-b.charStart)
    for(const run of runs){
      const y=run.y/height,h=run.h/height
      let row=lines.at(-1)
      const start=run.charStart
      if(!row||row.n!==n||start!==row.end||Math.abs(row.y+row.h/2-y-h/2)>Math.max(row.h,h)*.55){
        row={n,start,y,h,x:[]}
        lines.push(row)
      }else row.x.pop()
      for(const dx of run.charX)row.x.push((run.x+dx)/width)
      row.end=row.start+row.x.length-1
    }
  }
  return lines
}

// Layout comes from the very same engine that rendered this page. Never
// derive a cell address by guessing from the order of visible strings.
export function editLayout(doc,n){
  const {width,height}=JSON.parse(doc.getPageInfo(n))
  const rect=({x,y,w,h})=>({x:x/width,y:y/height,w:w/width,h:h/height})
  const cells=[]
  for(const t of JSON.parse(doc.getPageControlLayout(n)).controls){
    if(t.type!=='table')continue
    const table='H'+[t.secIdx,t.paraIdx,t.controlIdx].join('.')
    for(const c of t.cells??[]){
      const {row,col,rowSpan,colSpan}=c
      cells.push({...rect(c),table,row,col,rowSpan,colSpan,id:table+'.'+c.cellIdx+'.0'})
    }
  }
  return {native:true,cells}
}
function outside(run,box){
  const [x,y,right,bottom]=edges(box)
  return Math.max(0,x-run.x,y-run.y,run.x+run.w-right,run.y+run.h-bottom)
}

// A caret can be clamped to the cell even when the glyphs run far outside it.
// Compare the actual glyph runs with the table fragments on the same page.
export function measureLayout(doc,pages,targets){
  const tables=new Map(),text=new Map(),excess=new Map()
  for(const p of pages){
    if(p>=doc.pageCount())continue
    const {width,height}=JSON.parse(doc.getPageInfo(p))
    const cells=new Map()
    for(const t of JSON.parse(doc.getPageControlLayout(p)).controls){
      if(t.type!=='table')continue
      const key=tableKey(t,p)
      tables.set(key,edges(t))
      for(const cell of t.cells??[])cells.set(key+'/'+cell.cellIdx,cell)
    }
    for(const run of JSON.parse(doc.getPageTextLayout(p)).runs){
      if(!run.text?.trim())continue
      const id=idOf(run)
      if(targets.has(id))text.set(id,(text.get(id)??'')+run.text)
      const path=run.cellPath
      let cell=path?.length===1?cells.get(tableKey(run,p)+'/'+run.cellIdx):null
      if(path?.length>1){
        // The inner table's paragraph number is local to its outer cell.
        // Ask for the bounds at the complete path instead of its parent box.
        if(!cells.has(id)){
          let rect
          try{rect=JSON.parse(doc.getCursorRectByPath(run.secIdx,run.parentParaIdx,JSON.stringify(path),0))}
          catch{ /* The page boundary remains available for a hidden caret. */ }
          cells.set(id,rect?.pageIndex===p?rect.cellBounds:null)
        }
        cell=cells.get(id)
      }
      const amount=outside(run,cell??{x:0,y:0,w:width,h:height})
      if(amount>0)excess.set(id,Math.max(excess.get(id)??0,amount))
    }
  }
  return {tables,text,excess}
}

export function verifyLayout(previous,next,edits){
  const targets=new Set(edits.map(e=>e.id))
  const affected=new Set()
  for(const {id,page} of edits){
    affected.add(Math.min(page??0,next.count-1))
    affected.add(next.blocks.find(b=>b.id===id)?.page??0)
  }
  for(const p of affected)next.render(p)
  const pages=new Set(),total=Math.max(previous.count,next.count)
  if(total<=32)for(let p=0;p<total;p++)pages.add(p)
  else for(const p of affected)for(const n of [p-1,p,p+1])if(n>=0&&n<total)pages.add(n)
  const a=previous.measure(pages,targets),b=next.measure(pages,targets)
  for(const {id,before,after} of edits){
    if(normalize(a.text.get(id)??'')===normalize(before)){
      check(normalize(b.text.get(id)??'')===normalize(after),
        id+' · 수정한 글이 화면에 온전히 표시되지 않아 저장하지 않았습니다.')
    }
  }
  for(const [id,amount] of b.excess){
    // Allow rounding and a small glyph overhang. Existing defects in the
    // original are not grounds for rejecting unrelated corrections.
    check(amount<=(a.excess.get(id)??0)+2,
      id+' · 글자가 셀 또는 용지 경계를 넘어 저장하지 않았습니다. 문구를 줄이거나 너비를 확인하세요.')
  }
  const notes=[]
  if(previous.count!==next.count)notes.push(`쪽 수 변경 ${previous.count} → ${next.count}`)
  const moved=new Set()
  for(const key of new Set([...a.tables.keys(),...b.tables.keys()])){
    const old=a.tables.get(key),now=b.tables.get(key)
    if(!old||!now||old.some((v,i)=>Math.abs(v-now[i])>2))moved.add(Number(key.split('/')[0])+1)
  }
  if(moved.size)notes.push([...moved].slice(0,6).join(', ')+'쪽 표의 위치 또는 크기 변경')
  if(total>32)notes.push('수정한 쪽과 인접 쪽의 배치만 검사했습니다.')
  return notes.join(' · ')
}
