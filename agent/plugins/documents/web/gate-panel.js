// The AI chat panel every document window uses. It knows nothing about formats:
// it sends {question, mode, images} through `request('ask')`, shows the host's
// progress events (window.gateEvent), the changes of each run, and undo.
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n}

// Model replies use a little Markdown; render it as nodes (never as HTML).
// [label](docnav://block/N) cites a passage: clicking it scrolls the document
// there when the window offers window.gateNavigate; other links stay plain text.
function inline(parent,text){
  for(const part of text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]\n]+\]\([^)\s]+\))/)){
    if(!part)continue
    const link=part.match(/^\[([^\]]+)\]\(([^)]+)\)$/)
    if(link){
      const block=link[2].match(/^docnav:\/\/block\/(\d+)$/)
      if(block&&window.gateNavigate){
        const a=el('button','gate-nav',link[1]);a.type='button';a.title='문서에서 보기'
        a.onclick=()=>window.gateNavigate(Number(block[1]))
        parent.append(a)
      }else parent.append(link[1])
      continue
    }
    if(part.startsWith('**')&&part.endsWith('**')&&part.length>4)parent.append(el('strong',null,part.slice(2,-2)))
    else if(part.startsWith('`')&&part.endsWith('`')&&part.length>2)parent.append(el('code',null,part.slice(1,-1)))
    else parent.append(part)
  }
}
export function renderReply(target,text){
  target.replaceChildren()
  let list=null
  for(const raw of text.split('\n')){
    const line=raw.trimEnd()
    const item=line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/)
    if(item){
      const ordered=/^\s*\d/.test(line)
      if(!list||list.ordered!==ordered){list=el(ordered?'ol':'ul');list.ordered=ordered;target.append(list)}
      const li=el('li');inline(li,item[1]);list.append(li)
      continue
    }
    list=null
    if(!line.trim())continue
    const heading=line.match(/^#{1,4}\s+(.*)$/)
    const p=el(heading?'h4':'p');inline(p,heading?heading[1]:line);target.append(p)
  }
}

// The completed-work list: green and struck through when done, red with the reason when not.
export function renderTasks(target,tasks,{live=false}={}){
  target.replaceChildren(...tasks.map(t=>{
    const li=el('li','task '+(t.status==='done'?'done':t.status==='failed'?'failed':live?'todo':'failed'))
    li.append(el('span','task-mark',t.status==='done'?'완료':t.status==='failed'?'실패':live?'진행':'실패'),el('span','task-title',t.title))
    if(t.reason&&t.status!=='done')li.append(el('small','task-reason',t.reason))
    return li
  }))
  target.hidden=!tasks.length
}

export function gatePanel({root,request,notice,onBusy=()=>{},ask=payload=>request('ask',payload),onResult=()=>{},suggest=()=>null,
  modes=[['바로 편집','edit'],['질문만','read']]}){
  root.replaceChildren()
  const messages=el('div','gate-messages')
  messages.setAttribute('aria-live','polite')
  const welcome=el('div','gate-welcome')
  welcome.append(el('strong',null,'무엇을 도와드릴까요?'),
    el('p',null,'질문하거나 고칠 내용을 말해 주세요. 표시 도구로 동그라미를 치면 그 부분을 캡처해 함께 보냅니다.'))
  messages.append(welcome)
  const form=el('form','gate-composer')
  const chips=el('div','gate-chips')
  const input=el('textarea')
  input.rows=3
  input.maxLength=4000
  input.placeholder='예: 표의 성명 칸에 홍길동 넣어줘 · 이 문단을 공손하게 다듬어줘'
  input.setAttribute('aria-label','AI 요청')
  const row=el('div','gate-row')
  const mode=el('select')
  mode.setAttribute('aria-label','대화 모드')
  for(const [label,value] of modes)mode.append(new Option(label,value))
  const send=el('button','primary','보내기')
  send.type='submit'
  row.append(mode,el('span','gate-hint','Enter 보내기 · Shift+Enter 줄바꿈'),send)
  form.append(chips,input,row)
  root.append(messages,form)

  const attachments=[]
  let busy=false,live=null
  function scroll(){messages.scrollTop=messages.scrollHeight}
  function renderChips(){
    chips.replaceChildren(...attachments.map((a,i)=>{
      const chip=el('figure','gate-chip')
      const img=el('img');img.src=a.url;img.alt=a.label
      const x=el('button','gate-chip-x','×');x.type='button';x.title='첨부 빼기'
      x.onclick=()=>{attachments.splice(i,1);renderChips()}
      chip.append(img,el('figcaption',null,a.label),x)
      return chip
    }))
    chips.hidden=!attachments.length
  }
  renderChips()
  function bubble(text,cls){welcome.remove();const b=el('div','gate-msg '+cls,text);messages.append(b);scroll();return b}
  function setBusy(value){
    busy=value
    send.textContent=value?'중지':'보내기'
    send.classList.toggle('stop',value)
    input.disabled=value
    onBusy(value)
  }
  // progress from the host while a run is going
  window.gateEvent=event=>{
    if(!live)return
    if(event.type==='tool-start'){
      const last=live.steps.lastElementChild
      if(last?.className==='running')last.className='read'
      live.steps.append(el('li','running',event.label))
      live.summary.textContent=event.label
      live.box.classList.add('working')
    }else if(event.type==='tool-done'){
      // a call refused before it ran has no start event: it gets its own line
      let last=live.steps.lastElementChild
      if(!last||last.className!=='running'){last=el('li');live.steps.append(last)}
      last.className=event.error?'error':event.changed?'changed':'read'
      last.textContent=event.label
    }else if(event.type==='tasks'){
      renderTasks(live.tasks,event.tasks,{live:true})
      live.box.classList.add('has-tasks')
    }else if(event.type==='text'){
      renderReply(live.text,event.text)
    }
    scroll()
  }
  async function submit(question,images,{skipSuggest=false,echo=true}={}){
    if(echo){
      const user=bubble(question,'user')
      if(images.length)user.append(el('small',null,' · 캡처 '+images.length+'장'))
    }
    const hint=!skipSuggest&&mode.value==='edit'?suggest(question):null
    if(hint){
      // a request that reads like a rewrite: offer the focused way first
      const box=el('div','gate-msg assistant gate-suggest')
      box.append(el('p',null,hint.text))
      const row=el('div','gate-choice')
      for(const [label,action] of hint.choices){
        const b=el('button',action==='primary'?'primary':null,label);b.type='button'
        b.onclick=()=>{row.remove();box.append(el('small',null,'→ '+label));hint.choose(action,question,images)}
        row.append(b)
      }
      box.append(row);messages.append(box);scroll()
      return
    }
    const box=el('div','gate-msg assistant')
    const tasks=el('ol','gate-tasks');tasks.hidden=true
    const details=el('details','gate-details');const summary=el('summary',null,'진행 과정')
    const steps=el('ol','gate-steps');details.append(summary,steps)
    const text=el('div','gate-text')
    box.append(tasks,text,details)
    messages.append(box)
    live={box,steps,text,tasks,summary}
    setBusy(true)
    try{
      const result=await ask({question,mode:mode.value,images})
      const list=result.tasks??[]
      if(list.length){
        renderTasks(tasks,list)
        box.classList.add('has-tasks')
        // the list says what was done; a short closing line only if there is one
        const line=(result.text||'').split('\n').map(l=>l.trim()).filter(Boolean)
        if(!result.stopped&&line.length===1&&line[0].length<=80)renderReply(text,line[0]);else text.replaceChildren()
      }else renderReply(text,result.text||(result.changes?.length?'변경했습니다.':'답변이 없습니다.'))
      for(const step of steps.querySelectorAll('.running'))step.className='read'
      summary.textContent='진행 과정 '+steps.children.length+'단계'
      details.hidden=!steps.children.length
      const footer=await onResult(result,{question,box})
      if(result.changes?.length&&result.run){
        const foot=el('div','gate-changes')
        foot.append(el('span',null,footer?.label??('변경 '+result.changes.length+'건')))
        const undo=el('button',null,'이번 변경 되돌리기');undo.type='button'
        undo.onclick=async()=>{
          undo.disabled=true
          try{const r=await request('undo',{run:result.run});foot.firstChild.textContent=r.ok?'되돌렸습니다':'되돌리지 못했습니다 · '+r.reason;undo.hidden=true;if(r.ok)await footer?.undone?.()}
          catch(err){notice(err.message);undo.disabled=false}
        }
        foot.append(undo)
        box.append(foot)
      }else if(footer?.label){
        const foot=el('div','gate-changes');foot.append(el('span',null,footer.label));box.append(foot)
      }
    }catch(err){
      text.textContent=err.message
      box.classList.add('failed')
    }finally{
      box.classList.remove('working')
      live=null
      setBusy(false)
      input.focus()
      scroll()
    }
  }
  form.onsubmit=async e=>{
    e.preventDefault()
    if(busy){await request('cancel').catch(()=>{});return}
    const question=input.value.trim()
    if(!question)return
    const images=attachments.splice(0).map(a=>({base64:a.url.split(',')[1],mime:'image/png'}))
    renderChips()
    input.value=''
    await submit(question,images)
  }
  input.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();form.requestSubmit()}}
  return {
    attach(url,label){attachments.push({url,label});if(attachments.length>4)attachments.shift();renderChips();input.focus()},
    focus(){input.focus()},
    send(question,images=[],options){return submit(question,images,{skipSuggest:true,...options})},
    setMode(value){mode.value=value},
    note(text){welcome.remove();const b=el('div','gate-msg note',text);messages.append(b);scroll()},
    setWelcome(title,body){welcome.replaceChildren(el('strong',null,title),el('p',null,body))},
    get busy(){return busy},
  }
}
