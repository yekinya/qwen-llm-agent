// Browser text controls cannot see the line breaks in the HWP layout.
// Keep the visual side of a wrap separate from the logical text offset.
export function lineNavigation(){
  let lines=[],row,preferredX
  function reset(rows=[],point){
    lines=rows
    preferredX=undefined
    row=point&&lines.find(r=>r.n===point.n&&point.y>=r.y&&point.y<=r.y+r.h)
  }
  function at(end){
    if(row&&row.start<=end&&end<=row.end)return row
    return lines.find(r=>r.start<=end&&end<=r.end)
  }
  function caret({end,caret}){
    const current=at(end)
    if(!current||end!==current.start&&end!==current.end)return caret
    const {x,n,y,h,start}=current
    return {n,x:x[end-start],y,h}
  }
  function move(key,end){
    const current=at(end)
    if(!current)return
    if(key==='Home'||key==='End'){
      preferredX=undefined
      row=current
      return key==='Home'?current.start:current.end
    }
    const up=key==='ArrowUp'
    const next=lines[lines.indexOf(current)+(up?-1:1)]
    if(!next)return up?current.start:current.end
    preferredX??=current.x[end-current.start]
    let best=0
    for(let i=1;i<next.x.length;i++){
      if(Math.abs(next.x[i]-preferredX)<Math.abs(next.x[best]-preferredX))best=i
    }
    row=next
    return next.start+best
  }
  return {reset,caret,move,horizontal(key,end){
    preferredX=undefined
    row=key==='ArrowLeft'?lines.find(r=>r.start===end-1):undefined
  }}
}
