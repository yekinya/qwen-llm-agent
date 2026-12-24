const icons={
  doc:'M5 3h9l5 5v13H5z M14 3v6h5 M9 13h6 M9 17h4',
  cursor:'M4 3l16 9-7 1 4 7-3 1-4-7-4 5z',
  pen:'M4 16 17 3l4 4L8 20l-5 1z M14 6l4 4',
  high:'M4 15l5 5 12-12-5-5z M6 17l-3 4h5 M11 9l5 5',
  box:'M4 5h16v14H4z', arrow:'M4 20 20 4M9 4h11v11',
  area:'M3 7V3h4 M11 3h2 M17 3h4v4 M21 11v2 M21 17v4h-4 M13 21h-2 M7 21H3v-4 M3 13v-2 M9 9h6v6H9z',
  trash:'M3 6h18 M6 6l1 15h10l1-15 M9 6V3h6v3 M10 10v7 M14 10v7',
  undo:'M9 5 3 11l6 6 M4 11h10q7 0 7 8',redo:'M15 5l6 6-6 6 M20 11H10q-7 0-7 8',
  save:'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',
  chat:'M4 4h16v13H9l-5 4z M8 9h8 M8 13h5',
  prev:'M15 5l-7 7 7 7',next:'M9 5l7 7-7 7',plus:'M5 12h14 M12 5v14',minus:'M5 12h14',
  close:'M6 6l12 12 M18 6 6 18',send:'M12 20V4 M5 11l7-7 7 7'
}
export const $=id=>document.getElementById(id)
for(const el of document.querySelectorAll('[data-icon]')){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  for(const [k,v] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-linecap':'round','stroke-linejoin':'round','stroke-width':'1.8','aria-hidden':'true'}))svg.setAttribute(k,v)
  const path=document.createElementNS(svg.namespaceURI,'path')
  path.setAttribute('d',icons[el.dataset.icon])
  svg.append(path)
  el.prepend(svg)
  if(el.title)el.setAttribute('aria-label',el.title)
}
export function annotations(change){
  let canvas,ctx,locked=false
  const pages=new Map()
  let tool='move',current,stroke
  const select=value=>{
    tool=value
    for(const b of document.querySelectorAll('[data-tool]')){
      const active=b.dataset.tool===value
      b.classList.toggle('active',active)
      b.setAttribute('aria-pressed',active)
    }
    $('stage').classList.toggle('drawing',!locked&&value!=='move')
  }
  select(tool)
  for(const b of document.querySelectorAll('[data-tool]'))b.onclick=()=>select(b.dataset.tool)
  function draw({points,color,width,mode}){
    const [x,y]=points[0],[a,b]=points.at(-1)
    ctx.save()
    ctx.strokeStyle=ctx.fillStyle=color
    ctx.lineCap=ctx.lineJoin='round'
    ctx.lineWidth=mode==='high'?width*6:width
    if(mode==='high')ctx.globalAlpha=.3
    ctx.beginPath()
    ctx.moveTo(x,y)
    if(mode==='box'||mode==='area'){
      if(mode==='area'){
        ctx.globalAlpha=.14;ctx.fillRect(x,y,a-x,b-y)
        ctx.globalAlpha=1;ctx.setLineDash([10,7])
      }
      ctx.rect(x,y,a-x,b-y)
    }else if(mode==='arrow'){
      const angle=Math.atan2(b-y,a-x)
      ctx.lineTo(a,b)
      for(const sign of [-1,1]){
        ctx.moveTo(a,b)
        ctx.lineTo(a-24*Math.cos(angle+sign*.48),b-24*Math.sin(angle+sign*.48))
      }
    }else{
      for(const [px,py] of points)ctx.lineTo(px,py)
      if(points.length===1)ctx.lineTo(x+.1,y)
    }
    ctx.stroke();ctx.restore()
  }
  function paint(){
    ctx.clearRect(0,0,canvas.width,canvas.height)
    current.done.forEach(draw)
    if(stroke)draw(stroke)
    $('undo').disabled=$('clear').disabled=!current.done.length
    $('redo').disabled=!current.redo.length
  }
  function commit(){
    paint()
    change(current.done.length)
  }
  const point=e=>{
    const r=canvas.getBoundingClientRect()
    return [(e.clientX-r.left)*canvas.width/r.width,(e.clientY-r.top)*canvas.height/r.height]
  }
  function connect(canvas){
    canvas.onpointerdown=e=>{
      if(locked||tool==='move'||stroke||!e.isPrimary||e.button!==0)return
      canvas.setPointerCapture(e.pointerId)
      stroke={mode:tool,width:+$('width').value*1.7,color:$('color').value,points:[point(e)]}
      paint()
    }
    canvas.onpointermove=e=>{
      if(!stroke||!canvas.hasPointerCapture(e.pointerId))return
      if(['pen','high'].includes(tool))stroke.points.push(point(e))
      else stroke.points[1]=point(e)
      paint()
    }
    canvas.onpointerup=e=>{
      if(!stroke||!canvas.hasPointerCapture(e.pointerId))return
      current.done.push(stroke)
      stroke=null;current.redo=[];commit()
    }
    canvas.onpointercancel=()=>{stroke=null;paint()}
  }
  $('undo').onclick=()=>{current.redo.push(current.done.pop());commit()}
  $('redo').onclick=()=>{current.done.push(current.redo.pop());commit()}
  $('clear').onclick=()=>{current.done=[];current.redo=[];commit()}
  return {
    reset(){pages.clear()},
    get busy(){return !!stroke},
    lock(value){
      locked=value
      stroke=null
      select('move')
      if(canvas)paint()
      $('toolbar').hidden=value
      $('toolbar').inert=value
    },
    mount(n){
      canvas=$('ink')
      ctx=canvas.getContext('2d')
      connect(canvas)
      if(!pages.has(n))pages.set(n,{done:[],redo:[]})
      current=pages.get(n)
      stroke=null
      const ratio=$('paper').offsetHeight/$('paper').offsetWidth
      canvas.width=Math.min(1500,Math.floor(8000/ratio))
      canvas.height=Math.ceil(canvas.width*ratio)
      commit()
    }
  }
}

// Composite without scrolling the live viewer or changing its layout mid-stroke.
window.renderReference=png=>{
  const ink=$('ink'),image=$('content').querySelector('img')
  const out=document.createElement('canvas')
  const scale=Math.min((png?1800:1200)/ink.clientWidth,(png?4200:1800)/ink.clientHeight)
  out.width=Math.round(ink.clientWidth*scale)
  out.height=Math.round(ink.clientHeight*scale)
  const ctx=out.getContext('2d')
  ctx.fillStyle='#fff'
  ctx.fillRect(0,0,out.width,out.height)
  if(image)ctx.drawImage(image,0,0,out.width,out.height)
  else{
    const pre=$('content').firstElementChild,styles=getComputedStyle(pre)
    ctx.save()
    ctx.scale(scale,scale)
    ctx.fillStyle=styles.color
    ctx.font=styles.fontSize+' '+styles.fontFamily
    ctx.textBaseline='top'
    const x=parseFloat(styles.paddingLeft),line=parseFloat(styles.lineHeight)
    let y=parseFloat(styles.paddingTop)+(line-parseFloat(styles.fontSize))/2
    const max=pre.clientWidth-x-parseFloat(styles.paddingRight)
    for(const row of pre.textContent.split('\n')){
      let text='',width=0
      for(const ch of row){
        const value=ch==='\t'?'        ':ch
        const size=ctx.measureText(value).width
        if(width+size>max){ctx.fillText(text,x,y);text='';width=0;y+=line}
        text+=value;width+=size
      }
      ctx.fillText(text,x,y);y+=line
    }
    ctx.restore()
  }
  ctx.drawImage(ink,0,0,out.width,out.height)
  return out.toDataURL(png?'image/png':'image/jpeg',.86)
}
