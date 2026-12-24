import {continuous} from './pages.js'
import {editing} from './inline.js'
import {$,annotations} from './tools.js'

let state,n=0,viewCount,zoom=1,selected,offset=0,ref=false,working=false,pending
let noticeTimer,thumbTimer,queryTimer
const aside=document.querySelector('aside')
const node=(tag,text,style)=>{
  const el=document.createElement(tag)
  el.textContent=text
  if(style)el.className=style
  return el
}
function notice(text,persist=false){
  clearTimeout(noticeTimer)
  $('notice').textContent=text
  $('notice').hidden=!text
  if(!persist)noticeTimer=setTimeout(()=>$('notice').hidden=true,5400)
}
let queue=Promise.resolve()
function request(op,extra={}){
  const args={op,n,version:state?.version,ref,...extra}
  const result=queue.then(()=>window.documentAction(args))
  queue=result.catch(()=>{})
  return result.then(r=>{if(r.error)throw Error(r.error);return r.value})
}
async function run(fn){
  if(working)return
  working=true
  const timer=setTimeout(()=>notice('문서를 처리하고 있습니다…',true),650)
  try{
    $('notice').hidden=true
    await fn()
    if($('notice').textContent==='문서를 처리하고 있습니다…')notice('')
  }catch(e){notice(e.message,true)}
  finally{clearTimeout(timer);working=false}
}
const ink=annotations(count=>{
  ref=count>0
  $('include').checked=ref||!state.items
  $('drawing').textContent=ref?'표시 '+count+'개':''
  $('attachment').hidden=!ref
  clearTimeout(thumbTimer)
  if(!ref){$('thumb').removeAttribute('src');return}
  $('refLabel').textContent=(n+1)+'쪽 · 표시 '+count+'개 포함'
  const page=n,version=state.version
  thumbTimer=setTimeout(async()=>{
    try{
      const image=await request('thumbnail')
      if(page===n&&version===state.version&&ref)$('thumb').src=image
    }catch{notice('참조 이미지를 만들 수 없습니다. 화면 크기를 조절해 주세요.')}
  },140)
})
function resize(){
  const width=Math.max(300,Math.min(880,$('stage').clientWidth-52))*zoom
  $('stage').style.setProperty('--page-width',width+'px')
  $('stage').style.setProperty('--page-font',width/57+'px')
  $('fit').textContent=Math.round(zoom*100)+'%'
}
new ResizeObserver(resize).observe($('stage'))
function updateCount(count){
  viewCount=count
  $('count').textContent='/ '+count
  $('page').max=count
  $('next').disabled=n>=count-1
  $('meta').textContent=state.ext.toUpperCase()+'  ·  '+count+'쪽  ·  '+(state.editable?'수정본 저장 가능':'보기 전용')
}
const pages=continuous({source:num=>inline.source(num),ink,notice,mounted:(slot,item)=>inline.mount(slot,item),activate(num){
  n=num
  if(selected?.page!=null&&selected.page!==n&&$('save').disabled){
    selected=null
    $('draft').value=''
    $('draft').disabled=true
    $('label').textContent='수정할 항목을 선택하세요'
  }
  $('page').value=n+1
  $('prev').disabled=n===0
  $('next').disabled=n>=viewCount-1
}})
const showPage=pages.go
const inline=editing({request,ink,notice,slots:()=>pages.slots,ensure:pages.ensure,
  adjust(count=state.count){
    if(count===viewCount)return
    updateCount(count)
    pages.adjust(count)
  },syncDraft(id,text){
    if(!state?.canExportPDF)return
    if(!id){
      selected=null
      $('draft').disabled=$('save').disabled=true
      $('draft').value=''
      $('label').textContent='수정할 항목을 선택하세요'
    }else if(selected?.id===id){
      if($('draft').value!==text)$('draft').value=text
      $('save').disabled=!inline.dirty
    }
  },select(b,text=b.text){
    selected=b
    $('label').textContent=b.label
    $('draft').value=text
    $('draft').disabled=false
    $('save').disabled=!state.canExportPDF||!inline.dirty
  }
})
function status(info){
  const initial=!state
  state=info
  document.title=info.name+' · 문서 작업실'
  $('name').textContent=info.name
  updateCount(info.count)
  $('note').textContent=info.note
  $('export-pdf').hidden=!info.canExportPDF
  $('place').hidden=info.ext!=='pdf'
  $('edit').disabled=$('mode').disabled=!info.editable
  $('edit').title=info.editable?'문서에서 직접 편집':info.note
  if(initial||!info.editable)$('mode').value=info.editable?'edit':'read'
  $('save').textContent=info.output.toUpperCase()+' 수정본 저장'
  $('search').value=''
  selected=null
  $('label').textContent='수정할 항목을 선택하세요'
  $('draft').value=''
  $('draft').disabled=$('save').disabled=true
  pending?.remove()
  pending=null
}
function message(text,owner=false){
  $('messages').append(node('div',text,owner?'msg owner':'msg'))
  $('messages').scrollTop=$('messages').scrollHeight
}
// what the AI did, as a list: done in green and struck through, failed in red with the reason
function tasks(list,answer){
  const box=node('div','','msg tasks')
  const ol=document.createElement('ol')
  for(const t of list){
    const li=node('li','',t.status==='done'?'done':'failed')
    li.append(node('b',t.status==='done'?'완료':'실패'),node('span',t.title))
    if(t.reason&&t.status!=='done')li.append(node('small',t.reason))
    ol.append(li)
  }
  box.append(ol)
  const line=(answer||'').trim()
  if(line&&!line.includes('\n')&&line.length<=80)box.append(node('p',line))
  $('messages').append(box)
  $('messages').scrollTop=$('messages').scrollHeight
}
async function saved(info){
  const page=Math.min(info.page??n,info.count-1)
  const oldPaper=$('paper')
  const position=page===n&&oldPaper?($('stage').getBoundingClientRect().top-oldPaper.getBoundingClientRect().top)/oldPaper.offsetHeight:null
  ink.reset()
  status(info)
  inline.clear()
  await pages.reset(reflow()?1:info.count,reflow()?0:page)
  if(position!==null)$('stage').scrollTop+=$('paper').getBoundingClientRect().top-$('stage').getBoundingClientRect().top+position*$('paper').offsetHeight
  if(info.anchor)Array.from($('paper').querySelectorAll('[data-block]')).find(el=>el.dataset.block===info.anchor)?.scrollIntoView({block:'center'})
  const label=(info.revision?'v'+info.revision+' 저장 · ':'저장 · ')+info.name
  message(label+' (원본과 이전 버전은 문서 폴더에)')
  if(!$('editor').hidden)await list()
  notice(label+(info.review?' · '+info.review:''),!!info.review)
}
async function list(start=0){
  const result=await request('search',{query:$('search').value,offset:start})
  offset=start
  $('list').replaceChildren()
  for(const b of result.items){
    const button=node('button','')
    button.append(node('small',b.label),node('span',b.text||(b.field?'빈칸':'빈 문단')))
    button.onclick=()=>run(async()=>{
      if(b.page!=null&&b.page!==n&&b.page<state.count)await showPage(b.page)
      selected=b
      if(state.canExportPDF){
        const caret=await inline.locate(b)
        if(!caret)return notice('이 문단의 위치를 찾지 못했습니다.')
        if(caret.n!==n)await showPage(caret.n)
        $('stage').scrollTop+=$('paper').getBoundingClientRect().top-$('stage').getBoundingClientRect().top+caret.y*$('paper').offsetHeight-$('stage').clientHeight/2
      }else{
        Array.from($('paper').querySelectorAll('[data-block]')).find(el=>el.dataset.block===b.id)?.scrollIntoView({block:'center'})
        $('label').textContent=b.label
        $('draft').disabled=false
        $('draft').value=b.text
        $('save').disabled=true
      }
      $('draft').focus()
      for(const child of $('list').children)child.classList.toggle('active',child===button)
    })
    $('list').append(button)
  }
  $('range').textContent=result.total?(start+1)+'–'+(start+result.items.length)+' / '+result.total:'검색 결과 없음'
  $('back').disabled=!start
  $('forward').disabled=start+result.items.length>=result.total
}
async function panel(type){
  if(type==='chat'&&inline.enabled){
    if(inline.dirty||!$('save').disabled)return notice('입력한 글을 저장하거나 취소한 뒤 대화를 여세요.')
    await setEditing(false)
  }
  aside.hidden=false
  $('assistant').hidden=type==='editor'
  $('editor').hidden=type!=='editor'
  $('heading').textContent=type==='editor'?'본문 찾기':'문서 대화'
  if(type==='editor')await list()
  else $('question').focus()
}
function proposal(edits){
  pending=node('div','','change')
  pending.append(node('p','적용 전입니다. 내용을 확인해 주세요.'))
  pending.append(node('strong',state.output.toUpperCase()+' 수정본 · '+edits.length+'개 변경'))
  for(const e of edits){
    pending.append(node('small',e.label??e.id))
    if(e.before)pending.append(node('del',e.before))
    pending.append(node('ins',e.after))
  }
  const accept=node('button','적용 후 저장','primary'),cancel=node('button','취소')
  accept.onclick=()=>run(async()=>saved(await request('apply')))
  cancel.onclick=()=>run(async()=>{await request('cancel');await inline.preview([]);pending.remove();pending=null})
  pending.append(accept,' ',cancel)
  $('messages').append(pending)
  $('messages').scrollTop=$('messages').scrollHeight
}
let response
window.gateEvent=event=>{
  if(response)response.textContent=event.text??event.label??response.textContent
}
$('composer').onsubmit=e=>{
  e.preventDefault()
  if(response){window.documentAction({op:'cancel'});return}
  const question=$('question').value.trim()
  if(!question)return
  run(async()=>{
    pending?.remove()
    pending=null
    await inline.preview([])
    message(question,true)
    response=node('div','답변을 기다리고 있습니다.','msg')
    $('messages').append(response)
    const icon=[...$('send').childNodes]
    $('send').title='중지'
    $('send').textContent='중지'
    try{
      const mode=$('mode').value
      const result=await request('chat',{question,edit:mode!=='read',id:selected?.id,ref:$('include').checked})
      if(result.applied){
        // the AI gate already changed a copy: show what it did and open that copy
        if(result.tasks?.length)tasks(result.tasks,result.answer)
        else message(result.answer+(result.steps?.length?'\n\n변경 · '+result.steps.slice(0,8).join(' · '):''))
        await saved(result.applied)
      }else if(result.edits.length&&mode==='auto'){
        await saved(await request('apply'))
      }else if(result.edits.length){
        const page=result.edits[0].page
        if(page!=null&&page!==n)await showPage(page)
        await inline.preview(result.edits)
        proposal(result.edits)
      }else if(result.tasks?.length)tasks(result.tasks,result.answer)
      else message(result.answer)
      $('question').value=''
    }finally{
      response.remove()
      response=null
      $('send').title='보내기'
      $('send').replaceChildren(...icon)
    }
  })
}
$('include').onchange=()=>$('attachment').hidden=!ref||!$('include').checked
$('question').onkeydown=e=>{
  if(e.key==='Enter'&&!e.isComposing&&!e.shiftKey){e.preventDefault();$('composer').requestSubmit()}
}
$('search').oninput=()=>{
  clearTimeout(queryTimer)
  queryTimer=setTimeout(()=>run(()=>list()),180)
}
$('back').onclick=()=>run(()=>list(offset-60))
$('forward').onclick=()=>run(()=>list(offset+60))
$('draft').oninput=()=>{
  if(state.canExportPDF){
    if(!inline.revise(selected?.id,$('draft').value))notice('수정할 문단을 다시 선택하세요.')
  }else $('save').disabled=!selected||$('draft').value===selected.text
}
$('save').onclick=()=>state.canExportPDF?$('commit').click():run(async()=>{
  if(inline.dirty)return notice('문서 위에서 입력한 글을 먼저 저장하거나 취소하세요.')
  await saved(await request('save',{edits:[{id:selected.id,before:selected.text,after:$('draft').value}]}))
})
$('close').onclick=()=>aside.hidden=true
$('find').onclick=()=>run(()=>aside.hidden?panel('editor'):aside.hidden=true)
$('chat').onclick=()=>run(()=>panel('chat'))
const reflow=()=>inline.enabled&&['docx','xlsx'].includes(state.output)
async function setEditing(value){
  const before=reflow()
  if(!value&&state.ext==='pdf'&&!selected?.id?.startsWith('A'))await request('clear-places')
  await inline.mode(value,state.canMerge,state.canExportPDF)
  if(reflow()!==before){
    $('viewer').classList.toggle('reflow',reflow())
    await pages.reset(reflow()?1:state.count,0)
    if(reflow())$('instruction').textContent='연속 편집 · 편집 종료 시 인쇄 배치를 확인하세요'
  }
}
async function toggleEdit(){
  if(pending){
    await request('cancel')
    inline.adopt()
    pending.remove()
    pending=null
    notice('제안을 편집 중입니다. 문서에서 확인하고 수정본을 저장하세요.')
  }
  if(inline.enabled&&(inline.dirty||!$('save').disabled))return notice('편집을 종료하기 전에 변경 내용을 저장하거나 취소하세요.')
  await setEditing(!inline.enabled)
  aside.hidden=true
}
$('edit').onclick=()=>run(toggleEdit)
$('discard').onclick=()=>run(()=>inline.discard())
$('commit').onclick=()=>run(async()=>{
  if(inline.composing)return notice('한글 입력을 마친 뒤 저장하세요.')
  const edits=inline.edits
  if(!edits.length)return
  if(!state.canExportPDF&&!$('save').disabled)return notice('본문 찾기에서 입력한 글을 확인하세요. 문서와 동시에 저장할 수 없습니다.')
  const current=n
  $('viewer').inert=true
  inline.lock(true)
  $('editor').inert=true
  try{
    const info=await request('save',{edits})
    if(state.canExportPDF)info.page=current
    await saved({...info,anchor:edits[0].id})
  }finally{
    $('viewer').inert=false
    inline.lock(false)
    $('editor').inert=false
  }
})
$('merge').onclick=()=>run(async()=>{
  if(!inline.range||inline.dirty||!$('save').disabled)return notice('셀 선택과 저장하지 않은 글을 확인하세요.')
  await saved(await request('merge',{edits:inline.range}))
})
window.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){
    e.preventDefault()
    if(e.isComposing||inline.composing)return
    if(inline.dirty)$('commit').click()
    else if(!$('save').disabled)$('save').click()
  }
})
window.addEventListener('beforeunload',e=>{
  if(inline.dirty||!$('save').disabled){e.preventDefault();e.returnValue=true}
})
$('png').onclick=()=>run(async()=>notice('참조 저장 · '+await request('reference',{ref:true})))
$('export-pdf').onclick=()=>run(async()=>{
  if(pending||inline.dirty||!$('save').disabled)return notice('적용하지 않은 수정 내용이 있습니다. 먼저 저장하거나 취소하세요.')
  $('export-pdf').disabled=true
  try{
    const {name,opened}=await request('export-pdf')
    notice('PDF 저장 완료 · '+name+(opened?'':' · 새 창을 열 수 없습니다.'),!opened)
  }finally{$('export-pdf').disabled=false}
})
$('prev').onclick=()=>run(()=>showPage(n-1))
$('next').onclick=()=>run(()=>showPage(n+1))
$('page').onchange=()=>run(()=>showPage(Math.min(viewCount,Math.max(1,Math.round(+$('page').value)))-1))
$('fit').onclick=()=>{zoom=1;resize()}
$('less').onclick=()=>{zoom=Math.max(.5,zoom-.1);resize()}
$('more').onclick=()=>{zoom=Math.min(2.5,zoom+.1);resize()}
await run(async()=>{
  status(await request('status'))
  resize()
  await pages.reset(state.count,0)
  if(state.editor&&state.editable)await toggleEdit()
  else if(innerWidth<800)aside.hidden=true
  document.body.dataset.ready='true'
})
if(!document.body.dataset.ready)document.body.dataset.ready='failed'
