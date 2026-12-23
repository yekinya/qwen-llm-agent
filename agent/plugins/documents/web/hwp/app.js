import {createEditor} from '/editor/sdk/index.js'
import {gatePanel,renderTasks} from '/gate-panel.js'
import {marks} from '/marks.js'

// Three ways to work on the document:
//   보기       read only; the AI and the marks do the work (the default)
//   편집       the ribbon and the body open for direct editing; the AI stays available
//   집중 편집  the content alone, as text; the AI and the owner edit it, then it goes
//              back into the original with the original's look, as one new version
const $=id=>document.getElementById(id)
let noticeTimer
function notice(text,persist=false){
  clearTimeout(noticeTimer)
  $('notice').textContent=text
  $('notice').hidden=!text
  if(!persist)noticeTimer=setTimeout(()=>$('notice').hidden=true,5000)
}
async function request(op,args={}){
  const r=await window.documentAction({op,...args})
  if(r.error)throw Error(r.error)
  return r.value
}
const toBase64=bytes=>{
  let s=''
  for(let i=0;i<bytes.length;i+=0x8000)s+=String.fromCharCode(...bytes.subarray(i,i+0x8000))
  return btoa(s)
}
const fromBase64=text=>Uint8Array.from(atob(text),c=>c.charCodeAt(0))

let info,editor,shell=null,dirty=false,saving=false,mode='read',version=null
const exportBytes=async()=>info.ext==='hwpx'?await editor.exportHwpx():await editor.exportHwp()
function showState(){
  $('state').textContent=saving?'저장 중…':dirty?'수정됨 · 저장 전':version?`v${version} 저장됨 · 원본과 이전 버전은 문서 폴더에`:
    mode==='read'?'보기 · AI에게 요청하거나 [편집]을 누르세요':'원본 · 저장하면 새 버전을 만듭니다'
  $('save').disabled=saving||!dirty
  document.title=(dirty?'● ':'')+info.name+' · 한글 문서'
}
function setDirty(value){
  if(value===dirty)return
  dirty=value
  showState()
}

window.documentSnapshot=async()=>toBase64(await exportBytes())
window.documentSaved=async result=>{
  version=result.version
  await editor.notifySaved(result.name).catch(()=>{})
  dirty=false
  showState()
}
async function save(how={}){
  if(saving||(!dirty&&!how.force))return null
  saving=true
  showState()
  try{
    const bytes=await exportBytes()
    const {force,quiet,...meta}=how
    const result=await request('save',{base64:toBase64(bytes),...meta})
    version=result.version
    await editor.notifySaved(result.name).catch(()=>{})
    dirty=false
    if(!quiet)notice(`v${result.version} 저장 · ${result.name}`+(result.notes?.length?' · '+result.notes.join(', '):''))
    return result
  }catch(e){notice(e.message,true);return null}
  finally{saving=false;showState();if(mode==='edit')focusEditor()}
}
// after a header button, typing goes on in the document
function focusEditor(){try{editor?.element?.contentWindow?.focus()}catch{}}

// ---------- modes ----------
function setMode(next){
  if(next==='focus')return enterFocus()
  if(mode==='focus')closeFocus()
  mode=next
  document.body.dataset.mode=mode
  $('mode-read').setAttribute('aria-pressed',String(mode==='read'))
  $('mode-edit').setAttribute('aria-pressed',String(mode==='edit'))
  $('mode-focus').setAttribute('aria-pressed','false')
  shell?.setMode(mode)
  if(mode==='read'&&$('gate').hidden)toggleGate(true)
  if(mode==='edit')focusEditor()
  showState()
}
$('mode-read').onclick=()=>setMode('read')
$('mode-edit').onclick=()=>setMode('edit')
$('mode-focus').onclick=()=>mode==='focus'?setMode('read'):setMode('focus')

// one side panel at a time, so the page keeps its width
function toggleGate(open=$('gate').hidden){
  if(open&&!$('history').hidden)showVersions(false)
  $('gate').hidden=!open
  $('ai').setAttribute('aria-pressed',String(open))
  if(open)panel.focus()
}
$('ai').onclick=()=>toggleGate()

// ---------- AI ----------
const REWRITE=/(전체|전반|전부|통째|처음부터|문서를).{0,12}(다시|새로|고쳐|다듬|바꿔|써|수정|정리)|다시\s*써|재작성|새로\s*써|초안|다듬어|윤문|교정해|어투|말투|분량|늘려|줄여서|정리해\s*줘|구성을/
const panel=gatePanel({root:$('gate'),request,notice,
  ask:payload=>mode==='focus'?request('ask-content',{...payload,markdown:focus.read()}):request('ask',payload),
  suggest:question=>mode==='focus'||!REWRITE.test(question)?null:{
    text:'내용을 크게 고치는 요청입니다. 집중 편집으로 하면 내용만 먼저 정리해 보여 드리고, 확인하신 뒤 원본 모양 그대로 한 번에 반영합니다.',
    choices:[['집중 편집으로','primary'],['바로 고치기','direct']],
    async choose(action,question,images){
      if(action==='primary'){await enterFocus();if(mode==='focus')panel.send(question,images,{echo:false})}
      else panel.send(question,images,{echo:false})
    }},
  async onResult(result,{question}){
    if(mode==='focus'){
      if(typeof result.markdown==='string'&&result.markdown!==focus.read()){focus.load(result.markdown,{keepBase:true});return {label:'내용을 고쳤습니다 · [원본에 반영]을 누르면 새 버전으로 저장'}}
      return null
    }
    if(!result.changes?.length)return null
    const saved=result.version?result:null
    return {label:saved?`v${saved.version} 저장 · 변경 ${result.changes.length}건`:`변경 ${result.changes.length}건 · 저장하지 못했습니다`,
      async undone(){const back=await save({action:'ai',request:'되돌리기: '+question,force:true,quiet:true});if(back)notice(`되돌린 내용을 v${back.version}로 저장했습니다`)}}
  }})

const ink=marks({stage:document.querySelector('main'),toolbar:$('marking'),async onCapture(box,label){
  try{
    const stage=document.querySelector('main').getBoundingClientRect()
    const url=await request('capture',{x:stage.left+box.x,y:stage.top+box.y,w:box.w,h:box.h})
    if($('gate').hidden)toggleGate(true)
    panel.attach(url,label)
  }catch(e){notice(e.message)}
}})
function toggleMarks(on=!ink.on){
  ink.set(on)
  $('mark').setAttribute('aria-pressed',String(on))
  if(on)notice('동그라미나 상자로 표시하면 그 부분이 AI 첨부로 들어갑니다. 완료를 누르면 표시가 지워집니다.')
}
$('mark').onclick=()=>toggleMarks()
$('marking').querySelector('[data-act=done]').onclick=()=>toggleMarks(false)
$('save').onclick=()=>save()
async function exportPDF(){
  const button=$('export-pdf')
  button.disabled=true
  notice('PDF 만드는 중…',true)
  try{
    const r=await request('pdf',{base64:toBase64(await exportBytes())})
    notice('PDF 저장 완료 · '+r.name+(r.opened?'':' · 창은 열지 못했습니다'))
  }catch(e){notice(e.message,true)}
  finally{button.disabled=false}
}
$('export-pdf').onclick=exportPDF

// ---------- versions ----------
const ACTION={ai:'AI 편집',edit:'직접 편집',focus:'집중 편집',restore:'되돌리기',external:'다른 곳에서 바뀜',patch:'교정'}
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n}
async function showVersions(open=$('history').hidden){
  $('history').hidden=!open
  $('versions').setAttribute('aria-pressed',String(open))
  if(open&&!$('gate').hidden){$('gate').hidden=true;$('ai').setAttribute('aria-pressed','false')}
  if(!open)return
  try{
    const r=await request('versions')
    $('history-folder').textContent=r.versions.length?`보관 위치 · ${r.folder}/`:'아직 저장한 버전이 없습니다. 저장하면 원본은 문서 폴더에 보관됩니다.'
    const items=r.versions.map(v=>{
      const li=el('li',v.n===version?'current':null)
      const head=el('div','v-head')
      head.append(el('strong',null,'v'+v.n),el('small',null,[ACTION[v.action]??'',v.at?new Date(v.at).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):''].filter(Boolean).join(' · ')))
      li.append(head)
      if(v.request)li.append(el('p',null,v.request))
      if(v.tasks?.length){const t=el('ol','gate-tasks');renderTasks(t,v.tasks);li.append(t)}
      if(v.n!==version){const b=el('button',null,'이 버전으로 되돌리기');b.onclick=()=>restore(v.n);li.append(b)}
      return li
    })
    if(r.original){
      const li=el('li','original')
      const head=el('div','v-head');head.append(el('strong',null,'원본'),el('small',null,r.original));li.append(head)
      const b=el('button',null,'원본으로 되돌리기');b.onclick=()=>restore('original');li.append(b)
      items.push(li)
    }
    $('history-list').replaceChildren(...items)
  }catch(e){notice(e.message,true)}
}
async function restore(n){
  if(dirty&&!confirm('저장하지 않은 수정이 있습니다. 버리고 되돌릴까요?'))return
  try{
    const r=await request('restore',{n})
    await editor.loadFile(fromBase64(r.base64),info.name,{skipUnsavedGuard:true})
    version=r.version;dirty=false
    await editor.notifySaved(r.name).catch(()=>{})
    notice(`${n==='original'?'원본':'v'+n} 내용을 v${r.version}로 저장했습니다`)
    showState();showVersions(true)
  }catch(e){notice(e.message,true)}
}
$('versions').onclick=()=>showVersions()
$('history-close').onclick=()=>showVersions(false)

// ---------- focus (content first) ----------
const MARK=/^<!-- @([a-z][\w.-]*) (.*?) -->\s*$/
const focus=(()=>{
  let head='',blocks=[],base='',raw=false
  function parse(md){
    const lines=md.split('\n')
    let i=0;const h=[]
    if(lines[0]?.startsWith('<!-- 문서 내용')){while(i<lines.length&&!lines[i].includes('-->'))h.push(lines[i++]);h.push(lines[i++]??'')}
    const out=[];let cur={id:null,info:'',marker:null,lines:[]}
    for(;i<lines.length;i++){
      const m=lines[i].match(MARK)
      if(m){out.push(cur);cur={id:m[1],info:m[2],marker:lines[i],lines:[]};continue}
      if(!/^## 슬라이드 \d+\s*$/.test(lines[i]))cur.lines.push(lines[i])
    }
    out.push(cur)
    // a paragraph's block holds its first paragraph; what follows a blank line is new content, one card each
    const cards=[]
    for(const b of out){
      const parts=b.lines.join('\n').trim().split(/\n\s*\n/).map(t=>t.trim()).filter(Boolean)
      const whole=b.id&&/^[ts]/.test(b.id) // a table's cells and a slide box's lines stay together
      if(b.marker)cards.push({...b,text:whole?parts.join('\n\n'):parts.shift()??''})
      if(!whole)for(const text of parts)cards.push({id:null,info:'',marker:null,text})
    }
    return {head:h.join('\n'),blocks:cards}
  }
  function serialize(){
    if(raw)return $('focus-text').value
    return [head,'',...blocks.flatMap(b=>[...(b.marker?[b.marker]:[]),b.text,''])].join('\n').replace(/\n{3,}/g,'\n\n')
  }
  const grow=t=>{t.style.height='auto';t.style.height=t.scrollHeight+2+'px'}
  function render(previous){
    const before=previous?new Map(parse(previous).blocks.map(b=>[b.id,b.text])):null
    $('focus-blocks').replaceChildren(...blocks.map((b,i)=>{
      const card=el('div','block'+(b.id?.startsWith('t')?' table':'')+(before&&before.get(b.id)!==b.text?' changed':''))
      const label=el('div','block-label',b.id?b.info:'새 내용')
      const del=el('button','block-del','×');del.type='button';del.title='이 블록 지우기'
      del.onclick=()=>{blocks.splice(i,1);render();update()}
      label.append(del)
      const t=el('textarea');t.value=b.text;t.rows=1;t.spellcheck=false;t.setAttribute('aria-label',b.info||'내용')
      t.oninput=()=>{b.text=t.value;grow(t);card.classList.add('changed');update()}
      card.append(label,t)
      requestAnimationFrame(()=>grow(t))
      return card
    }))
  }
  function update(){
    const changed=serialize()!==base
    $('focus-apply').disabled=!changed
    $('focus-state').textContent=changed?'고친 내용이 있습니다 · [원본에 반영]을 누르면 새 버전으로 저장합니다':'내용만 고칩니다. 모양은 원본을 그대로 따릅니다.'
  }
  return {
    load(md,{keepBase=false}={}){
      const previous=keepBase?serialize():null
      const p=parse(md);head=p.head;blocks=p.blocks
      if(!keepBase)base=serialize()
      $('focus-text').value=md
      render(previous)
      update()
    },
    read:serialize,
    get changed(){return serialize()!==base},
    setRaw(on){
      if(on)$('focus-text').value=serialize()
      else if(raw){const p=parse($('focus-text').value);head=p.head;blocks=p.blocks;render()}
      raw=on
      $('focus-text').hidden=!on;$('focus-blocks').hidden=on
      update()
    },
  }
})()
$('focus-text').oninput=()=>{$('focus-apply').disabled=!focus.changed}
$('focus-raw').onchange=e=>focus.setRaw(e.target.checked)

async function enterFocus(){
  if(mode==='focus')return
  notice('내용을 정리하는 중…',true)
  try{
    const r=await request('content',{base64:toBase64(await exportBytes())})
    if(!r.markdown)throw Error('이 문서는 내용을 따로 꺼낼 수 없습니다.')
    focus.load(r.markdown)
    mode='focus'
    document.body.dataset.mode='focus'
    $('focus').hidden=false
    $('mode-read').setAttribute('aria-pressed','false')
    $('mode-edit').setAttribute('aria-pressed','false')
    $('mode-focus').setAttribute('aria-pressed','true')
    shell?.setMode('read')
    toggleGate(true)
    panel.note('집중 편집 · AI가 내용만 고칩니다. 반영 전까지 원본은 그대로입니다.')
    notice('')
  }catch(e){notice(e.message,true)}
}
function closeFocus(){
  $('focus').hidden=true
  $('focus-raw').checked=false
  focus.setRaw(false)
}
$('focus-cancel').onclick=()=>{
  if(focus.changed&&!confirm('반영하지 않은 내용 수정이 있습니다. 닫을까요?'))return
  setMode('read')
}
$('focus-apply').onclick=async()=>{
  const button=$('focus-apply')
  button.disabled=true
  notice('원본에 반영하는 중…',true)
  try{
    const r=await request('apply-content',{base64:toBase64(await exportBytes()),markdown:focus.read(),request:'집중 편집 반영'})
    if(!r.changed){notice('바뀐 내용이 없습니다.');button.disabled=false;return}
    // the editor draws its pages only when it is on screen
    setMode('read')
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    await editor.loadFile(fromBase64(r.base64),info.name,{skipUnsavedGuard:true})
    version=r.version;dirty=false
    await editor.notifySaved(r.name).catch(()=>{})
    showState()
    const failed=r.tasks.filter(t=>t.status!=='done').length
    panel.note(`원본에 반영 · v${r.version} 저장`+(failed?` · ${failed}건은 반영하지 못했습니다`:''))
    const box=el('div','gate-msg assistant has-tasks'),list=el('ol','gate-tasks');renderTasks(list,r.tasks);box.append(list)
    const messages=document.querySelector('.gate-messages');messages.append(box);messages.scrollTop=messages.scrollHeight
    notice(`v${r.version} 저장 · 원본 모양 그대로 반영했습니다`)
  }catch(e){notice(e.message,true);button.disabled=false}
}

// ---------- the editor frame calls back here ----------
window.qwenHost=action=>{
  if(action==='save')return save()
  if(action==='pdf')return exportPDF()
  if(action==='versions')return showVersions(true)
  if(action==='ai')return toggleGate(true)
  if(action==='focus')return setMode('focus')
  if(action==='mark')return toggleMarks(true)
  if(action==='read')return setMode('read')
  if(action==='read-only-hint')return notice('보기 모드입니다. 직접 고치려면 [편집]을 누르거나 AI에게 요청하세요.')
  if(action.startsWith('notice:'))return notice(action.slice(7))
}

function keys(target){
  target.addEventListener('keydown',e=>{
    if((e.metaKey||e.ctrlKey)&&!e.shiftKey&&e.key.toLowerCase()==='s'){e.preventDefault();e.stopPropagation();if(mode!=='focus')save()}
    if(e.key==='Escape'&&ink.on)toggleMarks(false)
  },true)
}
keys(window)
window.addEventListener('beforeunload',e=>{if(dirty||(mode==='focus'&&focus.changed)){e.preventDefault();e.returnValue=true}})

try{
  info=await request('open')
  $('name').textContent=info.name
  showState()
  editor=await createEditor('#editor',{studioUrl:'/editor/studio/index.html?chrome=embed&lang=ko'})
  await editor.loadFile(fromBase64(info.base64),info.name,{skipUnsavedGuard:true})
  delete info.base64
  await editor.plugins.load('ieum-agent')
  // the host's AI gate reaches the editor's plugin through this one function
  window.hwpInvoke=(method,args)=>editor.plugins.invoke('ieum-agent',method,args)
  const frame=editor.element.contentWindow
  for(let i=0;i<200&&!frame.qwenShell;i++)await new Promise(r=>setTimeout(r,25))
  shell=frame.qwenShell??null
  keys(frame)
  frame.addEventListener('ieum:dirty-changed',e=>setDirty(e.detail===true))
  setInterval(async()=>{
    if(saving)return
    try{setDirty((await editor.commands.context()).isDirty===true)}catch{}
  },1500)
  editor.element.title=''
  setMode('read')
  $('export-pdf').disabled=false
  document.body.dataset.ready='true'
}catch(e){
  notice(e.message||'편집기를 열지 못했습니다.',true)
  document.body.dataset.ready='failed'
}
