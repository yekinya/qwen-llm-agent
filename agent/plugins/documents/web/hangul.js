import {$} from './tools.js'
import {lineNavigation} from './lines.js'

// The textarea is only an input method (including Korean IME, clipboard,
// keyboard selection and undo). All visible text comes from the HWP engine.
export function hangulEditor({request,slots,changes,changed,select,notice,drawGrid,adjust,ensure}){
  const lines=lineNavigation(),stage=$('stage')
  const input=document.createElement('textarea')
  input.className='ime'
  input.tabIndex=-1
  input.hidden=true
  input.spellcheck=false
  input.wrap='off'
  input.maxLength=16000
  input.autocomplete='off'
  document.body.append(input)
  const controls=[...document.querySelectorAll('[data-align]')]
  let active,drag,revision=0,queued=false,redraw=false,epoch=0,follow=false,composing=false
  const countChars=s=>[...s].length
  const offset=(s,n)=>[...s].slice(0,n).join('').length
  const call=(pages,focus,edits=[...changes.values()])=>request('compose',{pages,focus,edits})

  function clearMarks(){
    for(const el of document.querySelectorAll('.text-caret,.text-selection'))el.remove()
  }
  function reset(){
    epoch++
    revision++
    redraw=false
    follow=composing=false
    lines.reset()
    active=drag=null
    input.blur()
    input.value=''
    input.hidden=true
    clearMarks()
    for(const b of controls){
      b.disabled=true
      b.setAttribute('aria-pressed','false')
    }
  }
  function mark(box,style){
    const slot=slots().find(s=>s.n===box.n)
    const layer=slot?.paper.querySelector('.native')
    if(!layer)return
    const el=document.createElement('span')
    el.className=style
    Object.assign(el.style,{left:box.x*100+'%',top:box.y*100+'%',height:box.h*100+'%'})
    if(box.w)el.style.width=box.w*100+'%'
    layer.append(el)
    return el
  }
  function positionInput(){
    if(document.activeElement!==input)return
    const r=stage.querySelector('.text-caret')?.getBoundingClientRect()
    if(!r)return
    input.style.left=r.left+'px'
    input.style.top=r.top+'px'
    input.style.height=r.height+'px'
  }
  stage.addEventListener('scroll',positionInput,{passive:true})
  new ResizeObserver(positionInput).observe(stage)
  new MutationObserver(positionInput).observe(stage,{attributes:true,attributeFilter:['style']})
  function paint(selection){
    clearMarks()
    if(!selection||!active||selection.id!==active.id||document.activeElement!==input)return
    if(selection.lines)lines.reset(selection.lines)
    for(const b of controls){
      b.disabled=false
      b.setAttribute('aria-pressed',String(selection.align===b.dataset.align))
    }
    let target
    if(selection.rects.length){
      const marks=selection.rects.map(box=>mark(box,'text-selection'))
      target=selection.start>selection.end?marks[0]:marks.at(-1)
    }else target=mark(lines.caret(selection),'text-caret')
    if(follow&&target){
      const same=target.closest('.paper')?.id==='paper'
      target.scrollIntoView({block:same?'nearest':'center',inline:'nearest'})
    }
    follow=false
    positionInput()
  }
  async function display(frames,valid){
    await Promise.all(frames.map(async frame=>{
      const slot=slots().find(s=>s.n===frame.n)
      if(!slot)return
      const img=new Image()
      img.alt=(frame.n+1)+'쪽'
      img.src=frame.src
      await img.decode()
      if(!valid()||!slot.ready||!slot.paper.isConnected)return
      slot.content.replaceChildren(img)
      slot.paper.toggleAttribute('data-composed',true)
      const layer=slot.paper.querySelector('.native')
      if(layer){
        for(const cell of layer.querySelectorAll('.cell'))cell.remove()
        drawGrid(layer,frame.cells)
      }
    }))
  }
  function selection(){
    if(!active)return
    const {value,selectionStart:a,selectionEnd:b,selectionDirection}=input
    const start=countChars(value.slice(0,a)),end=countChars(value.slice(0,b))
    return {id:active.id,start:selectionDirection==='backward'?end:start,end:selectionDirection==='backward'?start:end}
  }
  // Coalesce composition events. A late bitmap must not replace newer input.
  function update(content=false){
    revision++
    redraw||=content
    if(queued)return
    queued=true
    requestAnimationFrame(async()=>{
      const rev=revision,render=redraw
      const valid=()=>revision===rev
      try{
        if(!active&&!render)return
        const pages=render?slots().map(s=>s.n):[]
        const focus=selection()
        if(focus&&render)focus.lines=true
        const result=await call(pages,focus)
        if(!valid())return
        if(render)adjust(result.count)
        if(follow&&result.selection)await ensure(result.selection.caret.n)
        if(!valid())return
        await display(result.frames,valid)
        if(!valid())return
        redraw=false
        paint(result.selection)
      }catch(e){if(valid()){redraw=false;notice(e.message,true)}}
      finally{queued=false;if(!valid()&&(redraw||active))update()}
    })
  }
  function modify(align){
    if(!active)return
    follow=document.activeElement===input
    const {id,before,baseAlign}=active,after=input.value
    if(!changes.has(id)&&changes.size>=40){
      input.value=before
      changed(id,before)
      return notice('지금까지 수정한 40개 문단을 저장한 뒤 계속 입력하세요.')
    }
    const value=align??changes.get(id)?.align??baseAlign
    if(after===before&&value===baseAlign)changes.delete(id)
    else changes.set(id,{id,before,after,...(value!==baseAlign?{align:value}:{})})
    changed(id,after)
    update(true)
  }
  input.addEventListener('compositionstart',()=>composing=true)
  input.addEventListener('compositionend',()=>{composing=false;modify()})
  input.addEventListener('input',()=>modify())
  function beforeInput(e){
    if(!active)return
    if(e.inputType==='insertLineBreak'||e.inputType==='insertParagraph')e.preventDefault()
    if(!changes.has(active.id)&&changes.size>=40){
      e.preventDefault()
      notice('지금까지 수정한 40개 문단을 저장한 뒤 계속 입력하세요.')
    }
  }
  function paste(e){
    if(!active)return
    const field=e.currentTarget
    const text=e.clipboardData.getData('text/plain')
    if(/[\x00-\x08\x0a-\x1f\x7f]/.test(text)){
      e.preventDefault()
      notice('한 번에 한 문단씩 붙여넣으세요.')
    }else if(field.value.length+text.length-field.selectionEnd+field.selectionStart>field.maxLength){
      e.preventDefault()
      notice('문단 길이가 16,000자를 넘어 붙여넣지 않았습니다.')
    }
  }
  for(const field of [input,$('draft')]){
    field.addEventListener('beforeinput',beforeInput)
    field.addEventListener('paste',paste)
  }
  input.addEventListener('selectionchange',()=>{if(active&&document.activeElement===input)update()})
  input.addEventListener('blur',clearMarks)
  const alignKeys={l:'left',e:'center',r:'right',j:'justify'}
  input.onkeydown=e=>{
    if(e.isComposing||composing||!active)return
    const key=e.metaKey&&e.key==='ArrowLeft'?'Home':e.metaKey&&e.key==='ArrowRight'?'End':e.key
    if(!e.altKey&&!e.ctrlKey&&['ArrowUp','ArrowDown','Home','End'].includes(key)){
      const {start,end}=selection()
      const to=lines.move(key,end)
      if(to!=null){
        e.preventDefault()
        follow=true
        place(input.value,e.shiftKey?start:to,to)
        return
      }
    }
    if(e.key.startsWith('Arrow')){
      follow=true
      lines.horizontal(e.key,selection().end)
    }
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='a'){
      e.preventDefault()
      input.select()
      return
    }
    const align=alignKeys[e.key.toLowerCase()]
    if((e.metaKey||e.ctrlKey)&&align){e.preventDefault();modify(align)}
    if(e.key==='Escape'){input.blur();clearMarks()}
  }
  for(const btn of controls){
    btn.onmousedown=e=>e.preventDefault()
    btn.onclick=()=>{input.focus({preventScroll:true});modify(btn.dataset.align)}
  }
  function place(text,from,to){
    input.setSelectionRange(offset(text,Math.min(from,to)),offset(text,Math.max(from,to)),from>to?'backward':'forward')
    update()
  }
  function begin(s,detail,shift,point){
    if(!s)return
    const same=active?.id===s.id
    const anchor=same&&shift?selection().start:s.start
    if(!same||input.value!==s.text)input.value=s.text
    active=s
    follow=false
    lines.reset(s.lines,point)
    input.setAttribute('aria-label',s.label)
    input.dataset.block=s.id
    input.hidden=false
    input.focus({preventScroll:true})
    select({id:s.id,text:s.before,label:s.label,page:s.caret.n},s.text)
    let a=anchor,b=s.end
    if(detail>=3){a=0;b=countChars(s.text)}
    else if(detail===2){
      const chars=[...s.text]
      while(a>0&&!/\s/.test(chars[a-1]))a--
      while(b<chars.length&&!/\s/.test(chars[b]))b++
    }
    place(s.text,a,b)
    return {id:s.id,anchor:a}
  }
  function bind(layer,n){
    layer.classList.add('native')
    let lastClick
    const point=e=>{
      const r=layer.getBoundingClientRect(),clamp=v=>Math.min(1,Math.max(0,v))
      return {n,x:clamp((e.clientX-r.left)/r.width),y:clamp((e.clientY-r.top)/r.height)}
    }
    layer.onpointerdown=e=>{
      if(e.button!==0||!e.isPrimary||e.target!==layer)return
      e.preventDefault()
      layer.setPointerCapture(e.pointerId)
      const token=++epoch
      const detail=lastClick&&e.timeStamp-lastClick.time<420&&Math.hypot(e.clientX-lastClick.x,e.clientY-lastClick.y)<5?
        lastClick.detail+1:1
      lastClick={x:e.clientX,y:e.clientY,time:e.timeStamp,detail}
      const at=point(e)
      const down=call([],{point:at,lines:true}).then(({selection:s})=>{
        if(token===epoch)return begin(s,detail,e.shiftKey,at)
      }).catch(e=>notice(e.message,true))
      drag={down,token}
    }
    layer.onpointermove=e=>{
      if(!drag||!layer.hasPointerCapture(e.pointerId))return
      const current=drag
      current.next=point(e)
      if(current.pending)return
      current.pending=true
      current.down.then(async from=>{
        while(from&&current.next&&current.token===epoch){
          const point=current.next
          current.next=null
          const {selection:s}=await call([],{point})
          if(current.token===epoch&&s?.id===from.id)place(s.text,from.anchor,s.end)
        }
      }).catch(e=>notice(e.message,true)).finally(()=>current.pending=false)
    }
    layer.onlostpointercapture=()=>drag=null
  }
  reset()
  return {
    bind,reset,
    get composing(){return composing},
    lock(value){input.readOnly=value},
    revise(id,text){
      if(!active||id!==active.id||input.readOnly)return false
      input.value=text
      modify()
      return true
    },
    async render(n,edits,valid){
      const {frames}=await call([n],undefined,edits)
      await display(frames,valid)
    },
    async locate(b){
      const {selection:s}=await call([],{id:b.id,start:0,end:0,lines:true})
      if(s)begin(s,1,false)
      return s?.caret
    }
  }
}
