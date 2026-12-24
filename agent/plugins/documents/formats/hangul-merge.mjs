import {check} from './common.mjs'
import {mergeHwp} from './hwp-binary.mjs'
import {mergeHwpx} from './hwpx-package.mjs'

const key=c=>c.row+','+c.col
function snapshot({locations,blocks}){
  const result=new Map()
  for(const b of blocks){
    const {s,p,xmlPath}=locations.get(b.id)
    result.set(JSON.stringify([s,p,xmlPath]),b.text)
  }
  return result
}

// Resolve from the server's index, not row/column metadata supplied by a client.
export async function mergeCells({data,pkg,doc,index},ids){
  check(Array.isArray(ids)&&ids.length>=2&&ids.length<=1000&&new Set(ids).size===ids.length,
    '같은 표의 인접한 셀을 두 개 이상 선택하세요.')
  const targets=ids.map(id=>{
    const loc=index.locations.get(id)
    check(loc?.xmlPath.length===1&&loc.xmlPath[0].i===0,'본문 표의 셀만 합칠 수 있습니다.')
    const {s,p,args,xmlPath:[{ordinal}]}=loc
    const {row,col,rowSpan,colSpan}=JSON.parse(doc.getCellInfoByPath(...args))
    return {s,p,ordinal,row,col,rowSpan,colSpan,id}
  }).sort((a,b)=>a.row-b.row||a.col-b.col)
  const {s,p,ordinal,row,col,id}=targets[0]
  const rowEnd=Math.max(...targets.map(c=>c.row+c.rowSpan)),colEnd=Math.max(...targets.map(c=>c.col+c.colSpan))
  const rowSpan=rowEnd-row,colSpan=colEnd-col
  check(targets.every(c=>c.s===s&&c.p===p&&c.ordinal===ordinal&&c.col>=col)&&
    targets.reduce((sum,c)=>sum+c.rowSpan*c.colSpan,0)===rowSpan*colSpan,'빈틈없는 직사각형을 선택하세요.')
  const page=index.blocks.find(b=>b.id===id).page??0
  const expected=snapshot(index)
  const info={s,p,ordinal,row,col,rowSpan,colSpan,targets}
  let offset=0
  for(const t of targets){
    const count=doc.getCellParagraphCountByPath(...index.locations.get(t.id).args)
    for(let i=0;i<count;i++){
      const src=JSON.stringify([s,p,[{ordinal,row:t.row,col:t.col,i}]])
      const dest=JSON.stringify([s,p,[{ordinal,row,col,i:offset++}]])
      check(expected.has(src))
      const value=expected.get(src)
      expected.delete(src)
      expected.set(dest,value)
    }
  }
  const bytes=pkg?await mergeHwpx(pkg,info):await mergeHwp(data,info)
  return {bytes,page,verify(next){
    check(next.write,'합친 표를 다시 편집할 수 없습니다.')
    const actual=next.snapshot()
    check(actual.size===expected.size&&Array.from(expected).every(([id,text])=>actual.get(id)===text),
      '표 안팎의 문단이 변경되어 저장하지 않았습니다.')
    const merged=next.layout(Math.min(page,next.count-1)).cells.find(c=>c.table===id.split('.').slice(0,3).join('.')&&key(c)===key(info))
    check(merged&&merged.rowSpan===rowSpan&&merged.colSpan===colSpan,'합친 셀의 배치를 다시 확인해 주세요.')
    next.render(page)
  }}
}
export {snapshot}
