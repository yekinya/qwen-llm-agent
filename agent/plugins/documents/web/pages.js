import {$} from './tools.js'

// Retain stable page slots for scrolling and render a small window around
// the viewport. Only the active page owns the annotation controls.
export function continuous({source,ink,activate,mounted,notice}){
  const stage=$('stage')
  let slots=[],active,frame,observer,navigation=0
  function focus(slot){
    if(!slot?.ready||active===slot||ink.busy)return
    if(active)for(const el of [active.paper,active.content,active.canvas])el.removeAttribute('id')
    const old=active
    active=slot
    if(old&&!old.near)release(old)
    const {paper,content,canvas,n}=slot
    paper.id='paper';content.id='content';canvas.id='ink'
    activate(n)
    ink.mount(n)
  }
  function release(s){
    if(!s.ready||s===active||s.paper.contains(document.activeElement))return
    // A newly composed page can scroll into view before the observer
    // delivers its initial offscreen entry. Keep the live caret attached.
    const page=s.paper.getBoundingClientRect(),view=stage.getBoundingClientRect()
    if(page.bottom>=view.top&&page.top<=view.bottom)return
    s.ready=false
    s.content.replaceChildren()
    s.canvas.width=1
    s.paper.querySelector('.inline')?.remove()
    s.paper.setAttribute('aria-busy','true')
  }
  async function render(slot){
    if(slot.ready)return
    if(slot.loading)return slot.loading
    slot.loading=(async()=>{
      const {n,paper,content}=slot
      const item=await source(n)
      if(!paper.isConnected)return
      let el
      if(item.src){
        el=document.createElement('img')
        el.alt=(n+1)+'쪽'
        el.src=item.src
        await el.decode()
        paper.style.aspectRatio=el.naturalWidth+'/'+el.naturalHeight
      }else{
        el=document.createElement('pre')
        el.textContent=item.text||' '
        paper.style.aspectRatio='auto'
      }
      if(!paper.isConnected)return
      content.replaceChildren(el)
      slot.ready=true
      paper.removeAttribute('aria-busy')
      await mounted(slot,item)
      schedule()
    })()
    try{await slot.loading}finally{slot.loading=null}
  }
  function schedule(){
    if(frame)return
    frame=requestAnimationFrame(()=>{
      frame=0
      if(!slots.length||!active||ink.busy)return
      const rect=stage.getBoundingClientRect(),y=rect.top+rect.height*.42
      const current=slots.find(s=>s.paper.getBoundingClientRect().bottom>=y)??slots.at(-1)
      focus(current)
    })
  }
  stage.addEventListener('scroll',schedule,{passive:true})
  stage.addEventListener('pointerdown',event=>{
    const paper=event.target.closest('.paper')
    if(paper)focus(slots[+paper.dataset.page])
  },true)
  async function go(n){
    if(!slots[n])return
    const slot=slots[n],id=++navigation
    await render(slot)
    if(id!==navigation||!slot.paper.isConnected)return
    focus(slot)
    stage.scrollTop+=slot.paper.getBoundingClientRect().top-stage.getBoundingClientRect().top-20
  }
  function adjust(count){
    const removed=active?.n>=count
    while(slots.length>count){
      const slot=slots.pop()
      observer?.unobserve(slot.paper)
      slot.paper.remove()
      if(slot===active)active=null
    }
    while(slots.length<count){
      const n=slots.length
      const paper=document.createElement('article'),content=document.createElement('div'),canvas=document.createElement('canvas')
      paper.dataset.page=n
      paper.setAttribute('aria-label',(n+1)+'쪽')
      paper.setAttribute('aria-busy','true')
      paper.className='paper'
      content.className='content'
      canvas.className='ink'
      paper.append(content,canvas)
      stage.append(paper)
      slots.push({paper,content,canvas,n})
      observer?.observe(paper)
    }
    if(removed&&slots.length){
      const last=slots.at(-1)
      stage.scrollTop+=last.paper.getBoundingClientRect().top-stage.getBoundingClientRect().top-20
      focus(last)
    }
  }
  async function reset(count,n){
    observer?.disconnect()
    observer=active=null
    slots=[]
    stage.replaceChildren()
    adjust(count)
    await go(n)
    observer=new IntersectionObserver(entries=>{
      for(const {target,isIntersecting} of entries){
        if(!target.isConnected)continue
        const s=slots[+target.dataset.page]
        s.near=isIntersecting
        if(isIntersecting)render(s).then(()=>{
          if(!s.paper.isConnected)return
          if(!active)focus(s)
          if(!s.near)release(s)
        }).catch(e=>notice((s.n+1)+'쪽 · '+e.message,true))
        else release(s)
      }
    },{root:stage,rootMargin:'800px 0px'})
    for(const s of slots)observer.observe(s.paper)
  }
  return {reset,go,adjust,async ensure(n){
    if(slots[n])await render(slots[n])
  },get slots(){return slots.filter(s=>s.ready)}}
}
