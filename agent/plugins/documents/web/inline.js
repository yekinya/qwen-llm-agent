import {$} from './tools.js'
import {hangulEditor} from './hangul.js'

function region(parent,box,style){
  const el=document.createElement('div')
  el.className=style
  const {x,y,w,h,size}=box
  Object.assign(el.style,{left:x*100+'%',top:y*100+'%',width:w*100+'%',minHeight:h*100+'%',
    fontSize:size?size*100+'cqw':'',fontWeight:box.bold?'bold':''})
  parent.append(el)
  return el
}

export function editing({request,ink,slots,select,notice,adjust,ensure,syncDraft}){
  let enabled=false,cells=false,range,start,preview=[],generation=0
  const changes=new Map()
  const hangul=hangulEditor({request,slots,changes,changed,select,notice,drawGrid:grid,adjust,ensure})
  function changed(id,text){
    if(id)syncDraft(id,text)
    $('commit').disabled=$('discard').disabled=!changes.size
    $('commit').textContent=changes.size?'수정본 저장 · '+changes.size:'수정본 저장'
    $('send').disabled=changes.size>0
  }
  function cellMode(value){
    if(value){hangul.reset();syncDraft()}
    $('stage').classList.remove('placing')
    $('place').classList.remove('active')
    $('place').setAttribute('aria-pressed','false')
    cells=value
    start=range=null
    $('stage').classList.toggle('selecting',cells)
    $('select-cells').classList.toggle('active',cells)
    $('select-cells').setAttribute('aria-pressed',cells)
    $('type').classList.toggle('active',!cells)
    $('merge').disabled=true
    $('instruction').textContent=value?'같은 표 안에서 합칠 셀을 드래그하세요':'문구를 클릭하거나 드래그해 수정하세요'
    for(const el of document.querySelectorAll('.cell.selected'))el.classList.remove('selected')
  }
  $('type').onclick=()=>cellMode(false)
  $('place').onclick=()=>{
    const placing=!$('stage').classList.contains('placing')
    cellMode(false)
    if(!placing)return
    $('stage').classList.add('placing')
    $('type').classList.remove('active')
    $('place').classList.add('active')
    $('place').setAttribute('aria-pressed','true')
    $('instruction').textContent='글자 시작 위치를 빈 곳에서 클릭하세요'
  }
  $('stage').addEventListener('click',async event=>{
    if(!enabled||!$('stage').classList.contains('placing'))return
    const paper=event.target.closest('.paper')
    const slot=slots().find(s=>s.paper===paper)
    if(!slot)return
    const rect=paper.getBoundingClientRect()
    try{
      const id=await request('place',{n:slot.n,x:(event.clientX-rect.left)/rect.width,y:(event.clientY-rect.top)/rect.height})
      cellMode(false)
      await mount(slot)
      paper.querySelector('[data-block="'+id+'"]')?.focus()
    }catch(e){notice(e.message)}
  })
  $('select-cells').onclick=()=>{
    if(changes.size)return notice('입력한 글을 먼저 저장하거나 취소하세요.')
    cellMode(!cells)
  }
  document.addEventListener('pointerup',()=>start=null)
  document.addEventListener('pointercancel',()=>start=null)
  function grid(layer,boxes,existing){
    const targets=[]
    function extend(end){
      if(!start||start.table!==end.table)return
      const row=Math.min(start.row,end.row),col=Math.min(start.col,end.col)
      const bottom=Math.max(start.row+start.rowSpan,end.row+end.rowSpan)
      const right=Math.max(start.col+start.colSpan,end.col+end.colSpan)
      const selected=[]
      for(const {el,box:b} of targets){
        const inside=b.table===start.table&&b.row>=row&&b.col>=col&&b.row+b.rowSpan<=bottom&&b.col+b.colSpan<=right
        el.classList.toggle('selected',inside)
        if(inside)selected.push(b)
      }
      const complete=selected.reduce((a,b)=>a+b.colSpan*b.rowSpan,0)===(bottom-row)*(right-col)
      range=complete&&selected.length>1?selected.map(b=>b.id):null
      $('merge').disabled=!range
      $('instruction').textContent=complete?selected.length+'개 셀 선택 · 합치면 새 사본에 저장됩니다':'병합 셀 전체를 선택하세요'
    }
    for(const box of boxes){
      const el=existing?existing.get(box.id):region(layer,box,'cell')
      if(!el)continue
      el.setAttribute('aria-label',(box.row+1)+'행 '+(box.col+1)+'열')
      targets.push({el,box})
      el.onpointerdown=e=>{
        if(!cells||e.button!==0)return
        e.preventDefault()
        for(const c of document.querySelectorAll('.cell.selected'))c.classList.remove('selected')
        start=box
        extend(box)
      }
      el.onpointerenter=()=>extend(box)
    }
  }
  async function pdfPage(paper,layer,n,items,rev){
    const draw=layer.draw=(layer.draw??0)+1
    const edits=items.filter(e=>e.page===n)
    if(!edits.length&&!paper.hasAttribute('data-composed'))return
    const {src}=await request('pdf-draft',{edits,n})
    const img=new Image()
    img.alt=(n+1)+'쪽'
    img.src=src
    await img.decode()
    if(generation!==rev||!layer.isConnected||draw!==layer.draw)return
    paper.querySelector('.content').replaceChildren(img)
    paper.toggleAttribute('data-composed',edits.length>0)
  }
  function input(el,b,update){
    if(b.locked){el.textContent=b.text;return}
    el.dataset.block=b.id
    el.setAttribute('aria-label',b.label)
    el.setAttribute('role','textbox')
    el.contentEditable='plaintext-only'
    el.spellcheck=false
    el.textContent=changes.get(b.id)?.after??b.text
    el.classList.toggle('dirty',changes.has(b.id))
    el.onfocus=()=>select(b)
    el.onbeforeinput=e=>{if(['insertParagraph','insertLineBreak'].includes(e.inputType))e.preventDefault()}
    el.oninput=()=>{
      const after=el.textContent
      if(b.text===after)changes.delete(b.id)
      else changes.set(b.id,{id:b.id,before:b.text,after,page:b.page})
      el.classList.toggle('dirty',changes.has(b.id))
      changed()
      update?.()
    }
  }
  async function source(n){
    const edits=enabled?[...changes.values()]:preview
    if(!edits[0]?.id.startsWith('H'))return request('page',{n})
    const {frames}=await request('compose',{pages:[n],edits})
    return frames.length?{...frames[0],edits}:request('page',{n})
  }
  async function mount({paper,content,n},item){
    const rev=generation
    paper.querySelector('.inline')?.remove()
    const restore=paper.hasAttribute('data-composed')
    if(!enabled&&!preview.some(e=>e.page===n||e.id.startsWith('H'))&&!restore&&!item?.native)return
    let layout=item
    if(!layout?.native){
      layout=restore&&paper.dataset.hangul?{native:true,cells:[]}:await request('layout',{n})
    }
    const {cells,boxes,rows,grid:word,native}=layout
    if(rev!==generation||!paper.isConnected||paper.getAttribute('aria-busy'))return
    const layer=document.createElement('div')
    layer.className='inline'
    if(native){
      paper.dataset.hangul='true'
      if(enabled){
        hangul.bind(layer,n)
        grid(layer,cells)
        paper.append(layer)
      }
      const edits=enabled?[...changes.values()]:preview
      if((restore||edits.length||item?.native)&&JSON.stringify(item?.edits)!==JSON.stringify(edits))
        await hangul.render(n,edits,()=>generation===rev)
      paper.toggleAttribute('data-composed',edits.length>0)
      return
    }
    if(rows&&enabled){
      layer.classList.add('flow')
      const addressed=new Map(),elements=new Map(),tables=new Map()
      for(const c of word??[])for(const id of c.keys)addressed.set(id,c)
      for(const b of rows){
        const el=document.createElement('div')
        const c=addressed.get(b.id)
        if(c){
          if(!tables.has(c.table))tables.set(c.table,layer.appendChild(document.createElement('table')))
          const table=tables.get(c.table)
          if(!elements.has(c.id)){
            while(table.rows.length<=c.row)table.insertRow()
            const td=table.rows[c.row].insertCell()
            td.className='cell';td.colSpan=c.colSpan;td.rowSpan=c.rowSpan
            elements.set(c.id,td)
          }
          elements.get(c.id).append(el)
        }else{
          layer.append(el)
          if(!word&&!content.querySelector('pre'))el.dataset.label=b.label
        }
        input(el,b)
      }
      if(word)grid(layer,word,elements)
    }
    let typing
    const renderPDF=()=>pdfPage(paper,layer,n,enabled?[...changes.values()]:preview,rev)
    function queuePDF(){
      clearTimeout(typing)
      typing=setTimeout(()=>{
        if(layer.isConnected&&rev===generation)renderPDF().catch(e=>notice(e.message))
      },90)
    }
    for(const box of boxes??[]){
      if(enabled){
        const el=region(layer,box,'line'+(box.field||!box.text?' blank':''))
        input(el,{...box,page:n},queuePDF)
      }else{
        const e=preview.find(e=>e.id===box.id)
        if(e)region(layer,box,'suggestion')
      }
    }
    if(cells&&enabled)grid(layer,cells)
    paper.append(layer)
    if(boxes)await renderPDF()
  }
  async function refresh(){
    generation++
    await Promise.all(slots().map(slot=>mount(slot)))
  }
  async function mode(value,merge,native){
    enabled=value
    hangul.reset()
    $('align').hidden=!value||!native
    ink.lock(value)
    cellMode(false)
    $('editing').hidden=!value
    $('edit').classList.toggle('active',value)
    $('edit').setAttribute('aria-pressed',value)
    $('edit').lastChild.textContent=value?'편집 종료':'편집'
    $('select-cells').hidden=$('merge').hidden=!merge
    await refresh()
  }
  return {source,mount,mode,locate:hangul.locate,get enabled(){return enabled},get range(){return range},
    adopt(){
      for(const e of preview)changes.set(e.id,e)
      preview=[]
      changed()
    },
    get dirty(){return !!changes.size},get edits(){return [...changes.values()]},
    get composing(){return hangul.composing},
    lock:hangul.lock,revise:hangul.revise,
    clear(){hangul.reset();changes.clear();preview=[];cellMode(false);changed();generation++},
    async preview(edits){
      if(!edits.length&&preview[0]?.id.startsWith('H'))adjust()
      preview=edits
      await refresh()
      document.querySelector('.suggestion')?.scrollIntoView({block:'center'})
      const first=edits[0]
      if(first?.id.startsWith('H')){
        const {selection,count}=await request('compose',{pages:[],edits,focus:{id:first.id,start:0,end:0}})
        adjust(count)
        const paper=slots().find(s=>s.n===selection?.caret.n)?.paper
        if(paper)$('stage').scrollTop+=paper.getBoundingClientRect().top-$('stage').getBoundingClientRect().top+
          selection.caret.y*paper.offsetHeight-$('stage').clientHeight/2
      }
    },
    async discard(){hangul.reset();syncDraft();changes.clear();changed();adjust();await request('clear-places');await refresh()}}
}
