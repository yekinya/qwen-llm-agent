import {gatePanel,renderTasks} from '/gate-panel.js'
import {marks} from '/marks.js'

const $=id=>document.getElementById(id)
let info,agent,version=null,mode='read',busy=false,noticeTimer
function notice(text,persist=false){
  clearTimeout(noticeTimer)
  $('notice').textContent=text
  $('notice').hidden=!text
  if(!persist)noticeTimer=setTimeout(()=>$('notice').hidden=true,5000)
}
async function request(op,args={}){
  if(op==='undo'){
    if(busy||mode==='focus'||agent.isDirty())return {ok:false,reason:'먼저 작업 중인 내용을 확인해 주세요.'}
    return work(()=>invoke(op,args))
  }
  return invoke(op,args)
}
async function invoke(op,args){
  const r=await window.documentAction({op,...args})
  if(r.error)throw Error(r.error)
  return r.value
}
async function snapshot(){
  const bytes=await agent.bytes()
  if(bytes.toBase64)return bytes.toBase64()
  let raw=''
  for(let i=0;i<bytes.length;i+=32768)raw+=String.fromCharCode(...bytes.subarray(i,i+32768))
  return btoa(raw)
}

function showState(){
  const dirty=agent.isDirty(),saving=agent.isSaving()
  const state=saving?'저장 중…':dirty?'수정됨 · 저장 전':version?`v${version} 저장됨`:
    info.ext!==info.output?'저장하면 '+info.output.toUpperCase()+' 파일을 만듭니다':mode==='read'?'보기 · 읽기 전용':'원본 · 저장하면 새 버전을 만듭니다'
  if($('state').textContent!==state)$('state').textContent=state
  const title=(dirty?'● ':'')+info.name+' · 문서'
  if(document.title!==title)document.title=title
  $('save').disabled=busy||saving||!dirty||mode==='focus'
  $('export-pdf').disabled=busy||saving||mode==='focus'
  for(const m of ['read','edit','focus'])$('mode-'+m).disabled=busy||saving
}
window.officeSaved=({name,version:n,notes})=>{
  version=n
  info.name=name
  $('name').textContent=name
  showState()
  if(notes?.length)notice(notes.join(', '))
  if(!$('history').hidden)showVersions(true)
}

// Keep manual input out of a live run and its version save.
async function work(fn){
  if(busy||agent.isSaving())throw Error('진행 중인 작업을 기다려 주세요.')
  busy=true
  // An inert editor would drop its selection, which a run may set on purpose
  // (find, then "make this bold"). Cover it and hold keys back instead.
  document.body.classList.add('busy')
  agent.hold?.(true)
  $('focus').inert=$('history').inert=true
  showState()
  try{return await fn()}
  finally{
    busy=false
    document.body.classList.remove('busy')
    agent.hold?.(false)
    $('focus').inert=$('history').inert=false
    showState()
  }
}
async function save(){
  if(busy||agent.isSaving()||!agent.isDirty()||mode==='focus')return
  try{
    if(!await agent.save())throw Error('저장하지 못했습니다. 문서의 상태를 확인해 주세요.')
    if(mode==='edit')agent.focus()
  }catch(e){notice(e.message,true)}
  finally{showState()}
}
$('save').onclick=save
async function exportPDF(){
  notice('PDF 만드는 중…',true)
  try{
    const r=await work(async()=>request('pdf',{base64:await snapshot()}))
    notice('PDF 저장 완료 · '+r.name+(r.opened?'':' · 창은 열지 못했습니다'))
    return true
  }catch(e){notice(e.message,true);return false}
}
window.officeExportPDF=exportPDF
$('export-pdf').onclick=exportPDF

function setMode(next,applied=false){
  if(mode==='focus'&&next!=='focus'){
    if(!applied&&focus.changed&&!confirm('반영하지 않은 수정 내용이 있습니다. 닫을까요?'))return
    $('focus-raw').checked=false
    focus.setRaw(false)
  }
  mode=next
  document.body.dataset.mode=mode
  $('focus').hidden=mode!=='focus'
  for(const m of ['read','edit','focus'])$('mode-'+m).setAttribute('aria-pressed',String(mode===m))
  agent.setReadOnly(mode!=='edit')
  if(mode==='edit')agent.focus()
  if(mode==='focus'||(mode==='read'&&$('gate').hidden))toggleGate(true)
  showState()
}
$('mode-read').onclick=()=>setMode('read')
$('mode-edit').onclick=()=>setMode('edit')
$('mode-focus').onclick=()=>mode==='focus'?setMode('read'):enterFocus()
function toggleGate(open=$('gate').hidden){
  if(open&&!$('history').hidden)showVersions(false)
  $('gate').hidden=!open
  $('ai').setAttribute('aria-pressed',String(open))
  if(open)panel.focus()
}
$('ai').onclick=()=>toggleGate()

const REWRITE=/(전체|전반|전부|통째|처음부터|문서를).{0,12}(다시|새로|고쳐|다듬|바꿔|써|수정|정리)|다시\s*써|재작성|새로\s*써|초안|다듬어|윤문|교정해|어투|말투|분량|늘려|줄여서|정리해\s*줘|구성을/
const panel=gatePanel({root:$('gate'),request,notice,
  ask:payload=>work(async()=>{
    if(mode==='focus')return request('ask-content',{...payload,markdown:focus.read()})
    return request('ask',agent.tools().length?payload:{...payload,base64:await snapshot()})
  }),
  suggest:question=>mode==='focus'||!REWRITE.test(question)?null:{
    text:'내용을 크게 고치는 요청입니다. 집중 편집으로 하면 내용만 먼저 정리해 보여 드리고, 확인하신 뒤 원본 모양 그대로 한 번에 반영합니다.',
    choices:[['집중 편집으로','primary'],['바로 고치기','direct']],
    async choose(action,question,images){
      if(action==='primary'){await enterFocus();if(mode==='focus')panel.send(question,images,{echo:false})}
      else panel.send(question,images,{echo:false})
    }},
  onResult(result){
    if(mode==='focus'&&typeof result.markdown==='string'&&result.markdown!==focus.read()){
      focus.load(result.markdown,{keepBase:true})
      return {label:'내용을 고쳤습니다 · [원본에 반영]을 누르면 새 버전으로 저장됩니다'}
    }
    if(result.version)return {label:`v${result.version} 저장 · 변경 ${result.changes.length}건`}
  }})
$('gate').querySelector('.gate-row button').classList.add('ui-btn')

for(const button of $('marking').querySelectorAll('[data-color]')){
  button.dataset.color=getComputedStyle(button).backgroundColor
}
const ink=marks({stage:document.querySelector('main'),toolbar:$('marking'),async onCapture(box,label){
  try{
    const stage=document.querySelector('main').getBoundingClientRect()
    const url=await request('capture',{x:stage.left+box.x,y:stage.top+box.y,w:box.w,h:box.h})
    if($('gate').hidden)toggleGate(true)
    panel.attach(url,label)
  }catch(e){notice(e.message)}
}})
$('marking').querySelector('.swatch.active').click()
function toggleMarks(on=!ink.on){
  ink.set(on)
  $('mark').setAttribute('aria-pressed',String(on))
  if(on)notice('동그라미나 상자로 표시하면 그 부분이 AI 첨부로 들어갑니다. 완료를 누르면 표시가 지워집니다.')
}
$('mark').onclick=()=>toggleMarks()
$('marking').querySelector('[data-act=done]').onclick=()=>toggleMarks(false)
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
      const li=el('li',v.n===version?'ui-card current':'ui-card')
      const head=el('div','v-head')
      head.append(el('strong',null,'v'+v.n),el('small',null,[ACTION[v.action]??'',v.at?new Date(v.at).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):''].filter(Boolean).join(' · ')))
      li.append(head)
      if(v.request)li.append(el('p',null,v.request))
      if(v.tasks?.length){const t=el('ol','gate-tasks');renderTasks(t,v.tasks);li.append(t)}
      if(v.n!==version){const b=el('button','ui-btn','이 버전으로 되돌리기');b.onclick=()=>restore(v.n);li.append(b)}
      return li
    })
    if(r.original){
      const li=el('li','ui-card original')
      const head=el('div','v-head');head.append(el('strong',null,'원본'),el('small',null,r.original));li.append(head)
      const b=el('button','ui-btn','원본으로 되돌리기');b.onclick=()=>restore('original');li.append(b)
      items.push(li)
    }
    $('history-list').replaceChildren(...items)
  }catch(e){notice(e.message,true)}
}
async function restore(n){
  if(mode==='focus'){notice('집중 편집을 먼저 마쳐 주세요.');return}
  if(agent.isDirty()&&!confirm('저장하지 않은 수정이 있습니다. 버리고 되돌릴까요?'))return
  try{
    const r=await work(()=>request('restore',{n}))
    notice(`${n==='original'?'원본':'v'+n} 내용을 v${r.version}로 저장했습니다`)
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
      if(info.kind==='slides'&&/^## 슬라이드 \d+\s*$/.test(lines[i])){
        out.push(cur)
        cur={heading:true,lines:[lines[i]]}
        continue
      }
      const m=lines[i].match(MARK)
      if(m){out.push(cur);cur={id:m[1],info:m[2],marker:lines[i],lines:[]};continue}
      cur.lines.push(lines[i])
    }
    out.push(cur)
    // a paragraph's block holds its first paragraph; what follows a blank line is new content, one card each
    const cards=[]
    for(const b of out){
      // A slide title line separates slides. Blank lines within a marked
      // text box belong to that box, even when the user edits in raw mode.
      if(info.kind==='slides'){
        const text=b.lines.join('\n').trim()
        if(b.marker||text)cards.push({...b,text})
        continue
      }
      const parts=b.lines.join('\n').trim().split(/\n\s*\n/).map(t=>t.trim()).filter(Boolean)
      const whole=b.info.startsWith('표(')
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
      if(b.heading)return el('h3','slide-heading',b.text.slice(3))
      const card=el('div','ui-card block'+(b.info.startsWith('표(')?' table':'')+(before&&before.get(b.id)!==b.text?' changed':''))
      const label=el('div','block-label',b.id?b.info:'새 내용')
      const del=el('button','ui-icon-btn block-del','×');del.type='button';del.title='이 블록 지우기'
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
    const {markdown}=await work(async()=>request('content',{base64:await snapshot()}))
    if(!markdown)throw Error('이 문서는 내용을 따로 꺼낼 수 없습니다.')
    setMode('focus')
    focus.load(markdown)
    panel.note('집중 편집 · AI가 내용만 고칩니다. 반영 전까지 원본은 그대로입니다.')
    notice('')
  }catch(e){notice(e.message,true)}
}
$('focus-cancel').onclick=()=>setMode('read')
$('focus-apply').onclick=async()=>{
  notice('원본에 반영하는 중…',true)
  try{
    const r=await work(async()=>request('apply-content',{base64:await snapshot(),markdown:focus.read()}))
    if(!r.changed){notice('바뀐 내용이 없습니다.');return}
    setMode('read',true)
    const failed=r.tasks.filter(t=>t.status!=='done').length
    panel.note(`원본에 반영 · v${r.version} 저장`+(failed?` · ${failed}건은 반영하지 못했습니다`:''))
    const box=el('div','gate-msg assistant has-tasks'),list=el('ol','gate-tasks')
    renderTasks(list,r.tasks)
    box.append(list)
    const messages=$('gate').querySelector('.gate-messages')
    messages.append(box)
    messages.scrollTop=messages.scrollHeight
    notice(`v${r.version} 저장됨`)
  }catch(e){notice(e.message,true)}
}

window.addEventListener('keydown',e=>{
  if((e.metaKey||e.ctrlKey)&&!e.shiftKey&&(e.code==='KeyS'||e.key.toLowerCase()==='s')){
    e.preventDefault()
    if(agent)save()
  }
  if(e.key==='Escape'&&ink.on)toggleMarks(false)
},true)
window.addEventListener('beforeunload',e=>{
  if(agent?.isDirty()||(mode==='focus'&&focus.changed)){e.preventDefault();e.returnValue=true}
})

async function start(){
  info=await request('open')
  $('name').textContent=info.name
  if(info.kind==='slides'){
    $('editor').title='슬라이드 본문'
    $('gate').querySelector('textarea').placeholder='예: 마지막 슬라이드로 이동해 줘 · 선택한 제목을 짧게 바꿔 줘'
  }
  $('editor').src='/editor/'+info.kind+'/index.html'
  const frame=$('editor').contentWindow
  const until=performance.now()+55000
  while(!frame.qwenAgent?.ready?.()){
    if(frame.qwenAgent&&!frame.qwenAgent.ready)throw Error('문서 편집기를 다시 빌드해 주세요.')
    if(performance.now()>=until)throw Error('문서를 열지 못했습니다. 파일을 확인해 주세요.')
    await new Promise(resolve=>setTimeout(resolve,25))
  }
  agent=frame.qwenAgent
  if(agent.navigate)window.gateNavigate=index=>agent.navigate(index)
  setMode('read')
  document.querySelector('header').inert=$('stage').inert=$('gate').inert=false
  // Ribbon commands include header/footer and page setting edits which do
  // not emit input events on the main editable element.
  setInterval(showState,200)
  document.body.dataset.ready='true'
}
start().catch(e=>{
  notice(e.message,true)
  document.body.dataset.ready='failed'
})
