// Marks drawn over any document view (pen, highlighter, circle, box, arrow) and
// the capture of the marked part. The marks are a layer on the screen, not part
// of the document: turning marking off clears them; what was captured stays
// attached to the AI request. Works over any surface because the host captures
// the screen region, editor and marks together.
export function marks({stage,toolbar,onCapture}){
  const canvas=document.createElement('canvas')
  canvas.className='marks'
  stage.append(canvas)
  const ctx=canvas.getContext('2d')
  const state={tool:'circle',color:'#e5484d',width:4,on:false}
  let shapes=[],draft=null,pending=null,timer=null,ratio=1
  function size(){
    ratio=devicePixelRatio||1
    canvas.width=stage.clientWidth*ratio
    canvas.height=stage.clientHeight*ratio
    draw()
  }
  new ResizeObserver(size).observe(stage)
  function path(s){
    ctx.beginPath()
    if(s.tool==='pen'||s.tool==='high'){
      s.points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y))
    }else{
      const [[x0,y0],[x1,y1]]=[s.points[0],s.points.at(-1)]
      if(s.tool==='box')ctx.rect(Math.min(x0,x1),Math.min(y0,y1),Math.abs(x1-x0),Math.abs(y1-y0))
      if(s.tool==='circle')ctx.ellipse((x0+x1)/2,(y0+y1)/2,Math.max(1,Math.abs(x1-x0)/2),Math.max(1,Math.abs(y1-y0)/2),0,0,Math.PI*2)
      if(s.tool==='arrow'){
        const a=Math.atan2(y1-y0,x1-x0),h=8+s.width*2.5
        ctx.moveTo(x0,y0);ctx.lineTo(x1,y1)
        ctx.moveTo(x1-h*Math.cos(a-0.45),y1-h*Math.sin(a-0.45));ctx.lineTo(x1,y1);ctx.lineTo(x1-h*Math.cos(a+0.45),y1-h*Math.sin(a+0.45))
      }
    }
  }
  function draw(){
    ctx.setTransform(ratio,0,0,ratio,0,0)
    ctx.clearRect(0,0,canvas.width,canvas.height)
    for(const s of draft?[...shapes,draft]:shapes){
      ctx.save()
      ctx.lineCap=ctx.lineJoin='round'
      ctx.strokeStyle=s.color
      ctx.lineWidth=s.tool==='high'?s.width*4:s.width
      if(s.tool==='high'){ctx.globalAlpha=.32;ctx.globalCompositeOperation='multiply'}
      path(s)
      ctx.stroke()
      ctx.restore()
    }
  }
  const bounds=list=>{
    const xs=list.flatMap(s=>s.points.map(p=>p[0])),ys=list.flatMap(s=>s.points.map(p=>p[1]))
    const pad=36+Math.max(...list.map(s=>s.width))*2
    const x=Math.max(0,Math.min(...xs)-pad),y=Math.max(0,Math.min(...ys)-pad)
    return {x,y,w:Math.min(stage.clientWidth,Math.max(...xs)+pad)-x,h:Math.min(stage.clientHeight,Math.max(...ys)+pad)-y}
  }
  function queue(shape){
    // strokes close together in time make one capture (a circle drawn in two strokes)
    pending=pending?[...pending,shape]:[shape]
    clearTimeout(timer)
    timer=setTimeout(()=>{
      const list=pending;pending=null
      const box=bounds(list)
      if(box.w>8&&box.h>8)onCapture(box,'표시 영역')
    },shape.tool==='pen'||shape.tool==='high'?900:350)
  }
  const point=e=>{const r=canvas.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top]}
  canvas.onpointerdown=e=>{
    if(!state.on||e.button!==0)return
    canvas.setPointerCapture(e.pointerId)
    draft={tool:state.tool,color:state.color,width:state.width,points:[point(e)]}
  }
  canvas.onpointermove=e=>{
    if(!draft)return
    const p=point(e)
    if(draft.tool==='pen'||draft.tool==='high')draft.points.push(p)
    else draft.points[1]=p
    draw()
  }
  canvas.onpointerup=()=>{
    if(!draft)return
    const done=draft;draft=null
    if(done.points.length>1){shapes.push(done);queue(done)}
    draw()
  }
  function set(on){
    state.on=on
    canvas.classList.toggle('on',on)
    toolbar.hidden=!on
    if(!on){shapes=[];pending=null;clearTimeout(timer);draw()}
  }
  for(const b of toolbar.querySelectorAll('[data-tool]'))b.onclick=()=>{
    state.tool=b.dataset.tool
    for(const o of toolbar.querySelectorAll('[data-tool]'))o.classList.toggle('active',o===b)
  }
  for(const b of toolbar.querySelectorAll('[data-color]'))b.onclick=()=>{
    state.color=b.dataset.color
    for(const o of toolbar.querySelectorAll('[data-color]'))o.classList.toggle('active',o===b)
  }
  toolbar.querySelector('[data-width]').onchange=e=>state.width=+e.target.value
  toolbar.querySelector('[data-act=undo]').onclick=()=>{shapes.pop();draw()}
  toolbar.querySelector('[data-act=clear]').onclick=()=>{shapes=[];draw()}
  toolbar.querySelector('[data-act=capture]').onclick=()=>onCapture({x:0,y:0,w:stage.clientWidth,h:stage.clientHeight},'화면 전체')
  return {set,get on(){return state.on},get count(){return shapes.length}}
}
