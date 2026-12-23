import {readFile} from 'node:fs/promises'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM,VirtualConsole} from '../.local/velo/node_modules/jsdom/lib/api.js'
import {appFor,bundle,scenes} from './bundle.mjs'
import {setTimeout as delay} from 'node:timers/promises'
const pages=await bundle()
const indexes={}
for(const [app,path] of Object.entries(pages))indexes[app]=await readFile(path,'utf8')

test('공용 스타일과 가상 목록, 인라인 SQLite를 포함합니다',()=>{
  const css=indexes.mail.split('</style>')[0]
  for(const selector of ['.ui-empty','.ui-dialog','.fixed','.inset-0','.z-50','.flex','.truncate','.text-sm','.mac-incoming','prefers-reduced-motion'])
    assert.ok(css.includes(selector),selector)
  for(const html of Object.values(indexes)){
    assert.match(html,/AGFzbQE[A-Za-z0-9+/=]{500000,}/)
    assert.doesNotMatch(html,/<script src=/)
  }
})
// jsdom has no layout. Supply cell measurements only, leaving selection,
// hit testing, overflow counts and editing to the bundled calendar.
function calendarGeometry(w,scene){
  const narrow=scene.startsWith('calendar-week-narrow')
  w.innerWidth=narrow?900:scene.startsWith('calendar-day-detail')?1600:1200
  w.innerHeight=narrow?640:800
  if(!/^calendar-(create|month-more|popover|week$)/.test(scene))return
  const proto=w.HTMLElement.prototype
  const rect=proto.getBoundingClientRect
  Object.defineProperty(proto,'offsetHeight',{get(){return this.matches('.fc-timegrid-slots')?1392:0}})
  proto.getBoundingClientRect=function(){
    if(this.matches('.fc-daygrid-day'))return new w.DOMRect(0,0,140,98)
    if(this.matches('.fc-daygrid-day-events'))return new w.DOMRect(0,28,140,70)
    if(this.matches('.fc-daygrid-event-harness'))return new w.DOMRect(0,0,140,19)
    if(this.matches('.fc-timegrid-event:has([data-id="sample-1"])'))return new w.DOMRect(660,580,110,87)
    if(this.matches('.fc-timegrid-event:has([data-id="sample-6"])'))return new w.DOMRect(110,580,110,58)
    if(this.matches('.fc-timegrid-slots tr'))return new w.DOMRect(0,this.rowIndex*14.5,770,14.5)
    if(this.matches('.fc-timegrid-col[data-date]'))return new w.DOMRect((this.cellIndex-1)*110,0,110,1392)
    if(this.matches('.fc-timegrid-body,.fc-timegrid-cols,.fc-timegrid-slots'))return new w.DOMRect(0,0,770,1392)
    if(this.matches('.fc-scroller,.fc-scroller-harness,.cal-engine,.cal-content,.mac-calendar,.cal-body,#root'))
      return new w.DOMRect(0,0,1200,800)
    return rect.call(this)
  }
  w.document.elementFromPoint=x=>w.document.querySelectorAll('.fc-timegrid-col[data-date]')[Math.floor(x/110)]
}

async function fixture(t,scene='inbox',standalone=false,manual=true){
  const errors=[]
  const page=standalone?await readFile(new URL('../.local/preview/'+scene+'.html',import.meta.url),'utf8'):indexes[appFor(scene)]
  const {window}=new JSDOM(page,{runScripts:'dangerously',pretendToBeVisual:true,
    url:'file:///index.html'+(standalone?(manual&&scene.startsWith('calendar-')?'?manual':''):'?'+scene),
    beforeParse(w){
      Object.assign(w,{TextDecoder,TextEncoder})
      if(scene.startsWith('calendar-'))calendarGeometry(w,scene)
      Object.assign(w.URL,{createObjectURL:()=> 'blob:preview',revokeObjectURL:()=>{}})
    },
    virtualConsole:new VirtualConsole().on('error',err=>errors.push(String(err))).on('jsdomError',err=>errors.push(String(err)))})
  t.after(()=>{window.close();assert.deepEqual(errors,[])})
  const doc=window.document
  const find=selector=>doc.querySelector(selector)
  const all=selector=>Array.from(doc.querySelectorAll(selector))
  const wait=async condition=>{
    for(let i=0;i<200;i++){
      assert.deepEqual(errors,[])
      const value=condition()
      if(value)return value
      await delay(20)
    }
    assert.fail('화면에 항목이 없습니다. '+condition.toString())
  }
  const fill=(input,value)=>{
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set.call(input,value)
    input.dispatchEvent(new window.Event('input',{bubbles:true}))
  }
  const button=label=>all('button').find(node=>node.getAttribute('aria-label')===label||node.textContent===label)
  async function intent(control,target,view){
    let request
    window.addEventListener('preview-intent',e=>{request=e.detail},{once:true})
    control.click()
    await wait(()=>request)
    assert.equal(request.target,target)
    assert.equal(request.action,'window_show')
    assert.equal(request.args.view,view)
    return request.args.id
  }
  const count=()=>Number(find('[role=listbox]')?.dataset.count)
  await wait(()=>scene.startsWith('settings-')?find('.mail-prefs [role=tabpanel]'):scene.startsWith('compose-')?find('.mc-body .tiptap'):
    scene.startsWith('calendar-')?find('.cal-engine .fc-view'):
    scene.startsWith('contacts')?count()>0:scene==='empty'?find('input[type=email]'):count()>0&&all('[data-folder]').length===20)
  return {find,wait,fill,button,doc,window,all,count,page,intent}
}

for(const scene of scenes)test('오프라인 화면 '+scene,async t=>{
  const {find,all,count,page,wait,button,fill,window:w,doc,intent}=await fixture(t,scene,true)
  const base=scene.replace(/-dark$/,'')
  // Settings and compose replace the window title after mount.
  const appTitle=base.startsWith('calendar-')?'캘린더':base.startsWith('contacts')?'연락처':'메일'
  assert.ok(page.includes('<title>'+appTitle+'</title>'))
  assert.ok(page.includes(scene.endsWith('-dark')?'@media all{':'@media not all{'))
  if(scene.startsWith('settings-')){
    assert.equal(all('[role=tab]').length,9)
    const tab=scene.replace('-dark','').slice(9)
    assert.equal(find('.mail-prefs').dataset.tab,tab)
    assert.equal(doc.title,find('[role=tabpanel]').getAttribute('aria-label'))
    if(tab==='accounts')await wait(()=>all('.pref-list [aria-pressed]').length===3)
    if(tab==='rules')await wait(()=>all('.pref-rules input').length===3)
    if(tab==='general')assert.deepEqual(all('select').map(s=>s.value),['5','never','365','5000'])
    return
  }
  if(scene.startsWith('compose-')){
    await wait(()=>doc.title===(scene==='compose-new'?'새로운 메시지':'Re: 봄 전시 준비 일정'))
    assert.equal(all('.mc-chip').length,scene==='compose-new'?0:3)
    assert.ok(find('.mc-signature').textContent.includes('이민서'))
    assert.equal(button('초안 저장'),undefined)
    if(scene==='compose-new'){
      const field=find('#mc-to')
      fill(field,'강')
      const first=await wait(()=>find('.mc-suggestions [aria-selected=true]'))
      assert.match(first.textContent,/강민서/)
      field.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true}))
      await wait(()=>find('.mc-chip[title="minseo.kang@example.org"]'))
      assert.equal(find('.mc-chip[aria-invalid=true]'),null)
    }
    if(scene==='compose-reply')assert.match(find('.tiptap blockquote').textContent,/2026. 3. 5. 오후 3:18, 박도현 <dohyun@example.org> 작성:/)
    if(scene==='compose-format'){
      assert.ok(find('.mc-format'))
      assert.ok(find('.mc-files').textContent.includes('전시장 평면도.pdf'))
    }else if(scene!=='compose-new'){
      assert.match(find('.tiptap blockquote').textContent,/전시장/)
      assert.equal(find('#mc-subject').value,'Re: 봄 전시 준비 일정')
    }
    return
  }
  if(scene.startsWith('calendar-')){
    assert.equal(all('.cal-check input:checked').length,5)
    assert.equal(find('.cal-mini-days [data-today=true]').textContent,'19')
    await new Promise(done=>w.requestAnimationFrame(()=>w.requestAnimationFrame(done)))
    const visit=()=>find('.cal-block[data-id="sample-1"]')
    const double=el=>el.dispatchEvent(new w.MouseEvent('dblclick',{bubbles:true,detail:2}))
    const field=label=>find('.cal-info [aria-label="'+label+'"]')?.value
    if(base==='calendar-year'){
      assert.equal(all('.fc-multimonth-month').length,12)
      assert.ok(all('.cal-busy').length>60)
      assert.ok(find('.cal-heat-3'))
    }else if(base.startsWith('calendar-month')){
      assert.equal(all('td.fc-daygrid-day').length,42)
      assert.match(find('.fc-daygrid-body').textContent,/봄 전시 답사/)
    }else{
      assert.equal(all('.fc-col-header-cell').length,base.startsWith('calendar-day')?1:7)
      assert.match(find('.fc-timegrid').textContent,/겨울 공예전/)
    }
    if(base==='calendar-day'){
      const header=find('.fc-col-header-cell .cal-weekday')
      assert.equal(header.firstChild.textContent,'토')
      assert.equal(header.querySelector('.cal-number').textContent,'19')
      const gap=w.getComputedStyle(header).gap
      const spacing=w.getComputedStyle(doc.documentElement).getPropertyValue('--ui-space-3').trim()
      assert.equal(gap.replace('var(--ui-space-3)',spacing),'calc(12px / 2)')
    }
    if(base==='calendar-event'){
      assert.equal(field('제목'),'봄 전시 답사')
      assert.doesNotMatch(find('.cal-info').textContent,/원래 시간대/)
      button('보기 설정').click()
      const zone=await wait(()=>find('[aria-label="표시 시간대"]'))
      assert.equal(zone.value,'Asia/Seoul')
      zone.value='UTC'
      zone.dispatchEvent(new w.Event('change',{bubbles:true}))
      await wait(()=>field('시작 시각')==='오전 1:00')
      assert.match(find('.cal-info').textContent,/원래 시간대 Asia\/Seoul/)
    }
    if(base==='calendar-popover'){
      visit().click()
      await wait(()=>find('.cal-selected'))
      assert.equal(find('.cal-info'),null)
      double(visit())
      await wait(()=>find('.cal-editor'))
      assert.equal(field('제목'),'봄 전시 답사')
      assert.equal(field('시작 시각'),'오전 10:00')
      doc.body.dispatchEvent(new w.MouseEvent('mousedown',{bubbles:true}))
      await wait(()=>!find('.cal-editor'))
      const move=(type,y)=>visit().dispatchEvent(new w.MouseEvent(type,{bubbles:true,cancelable:true,clientX:695,clientY:y}))
      move('mousedown',588)
      move('mousemove',599)
      move('mousemove',617)
      await wait(()=>find('.fc-event-mirror'))
      assert.equal(find('.fc-event-mirror time').textContent,'오전 10:30 – 오후 12:00')
      assert.ok(find('.fc-timegrid-event-harness .cal-source'))
      move('mouseup',617)
      await wait(()=>!find('.fc-event-mirror')&&visit().querySelector('time').textContent.startsWith('오전 10:30'))
      double(visit())
      await wait(()=>field('시작 시각')==='오전 10:30')
    }
    if(base==='calendar-create'){
      const column=find('.fc-timegrid-col[data-date="2026-12-16"]')
      const drag=(type,y)=>column.dispatchEvent(new w.MouseEvent(type,{bubbles:true,cancelable:true,clientX:385,clientY:y}))
      drag('mousedown',698)
      drag('mousemove',715)
      drag('mousemove',752)
      await wait(()=>find('.fc-event-mirror'))
      assert.match(find('.fc-event-mirror time').textContent,/오후 12:00 – 오후 1:00/)
      drag('mouseup',752)
      const title=await wait(()=>find('.cal-editor .cal-title')===doc.activeElement && find('.cal-title'))
      assert.equal(title.value,'새로운 이벤트')
      assert.deepEqual([title.selectionStart,title.selectionEnd],[0,title.value.length])
      assert.equal(field('시작 날짜'),'2026. 12. 16.')
      assert.equal(field('종료 시각'),'오후 1:00')
      const guest=find('.cal-info [aria-label="참석자 이메일"]')
      guest.focus()
      fill(guest,'박도')
      const suggestion=await wait(()=>find('#cal-guests [role=option]'))
      assert.match(suggestion.textContent,/박도현.*dohyun@example.org/)
      suggestion.click()
      await wait(()=>find('.cal-guests .cal-chip [title="dohyun@example.org"]'))
    }
    if(base==='calendar-month-more'){
      const link=await wait(()=>find('[data-date="2026-12-19"] .fc-daygrid-more-link'))
      link.click()
      await wait(()=>find('.cal-more'))
      assert.match(find('.cal-more header').textContent,/12월 19일 토요일/)
      const item=all('.cal-more .cal-agenda-item').find(el=>el.textContent.includes('봄 전시 답사'))
      item.click()
      await wait(()=>item.getAttribute('aria-pressed')==='true')
      double(item)
      await wait(()=>find('.cal-editor'))
      assert.equal(field('제목'),'봄 전시 답사')
    }
    if(base==='calendar-day-detail'){
      assert.equal(all('.cal-mini').length,1)
      assert.ok(find('.cal-day-detail [data-busy=true]'))
      assert.ok(all('.cal-agenda-item').length>=6)
      visit().click()
      await wait(()=>find('.cal-day-detail .cal-info'))
      assert.equal(field('위치'),'북촌 갤러리')
    }
    if(base==='calendar-week-narrow'){
      assert.deepEqual([w.innerWidth,w.innerHeight],[900,640])
      assert.equal(find('.cal-engine').dataset.view,'week')
      assert.equal(find('.cal-info'),null)
    }
    if(base==='calendar-quick'){
      w.dispatchEvent(new w.KeyboardEvent('keydown',{key:'n',metaKey:true,altKey:true}))
      fill(await wait(()=>find('.cal-quick input')),'내일 오후 3시 치과')
      await wait(()=>find('.cal-quick small')?.textContent.includes('오후 3:00'))
      find('.cal-quick').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}))
      await wait(()=>find('.cal-editor'))
      assert.equal(field('제목'),'치과')
      assert.equal(field('시작 날짜'),'2026. 12. 20.')
      assert.equal(field('시작 시각'),'오후 3:00')
    }
    return
  }
  if(scene.startsWith('contacts')){
    assert.equal(find('aside [title="모든 연락처"] .mac-count').textContent,'200')
    assert.equal(find('aside [title="메일에서 수집"] .mac-count').textContent,'50')
    assert.equal(all('aside section:last-child button').length,3)
    assert.ok(find('.ab-portrait img')?.src.startsWith('data:image/'))
    if(scene==='contacts-search'){
      assert.equal(find('input[type=search]').value,'ㄱㅁ')
      assert.equal(find('[role=option] mark').textContent,'강민')
      assert.ok(count()>1 && count()<200)
    }else assert.equal(count(),200)
    if(scene==='contacts-edit')assert.equal(find('#ab-edit [aria-label="이름"]').value,'민서')
    if(scene==='contacts-import'){
      assert.equal(find('dialog h2').textContent,'6명 가져오기 · 중복 2명 병합')
      button('가져오기').click()
      await wait(()=>count()===204)
    }
    if(scene==='contacts' || scene==='contacts-dark'){
      assert.match(find('article').textContent,/최근 주고받은 메일 28통/)
      assert.ok(all('[role=option]').length<24)
      find('aside [title="스튜디오 CardDAV"]').click()
      await wait(()=>count()===45)
    }
    return
  }
  if(scene==='empty'){
    assert.equal(find('aside'),null)
    fill(find('input[type=email]'),'tester@example.org')
    await wait(()=>find('input[type=password]'))
    assert.ok(button('연결').disabled)
    return
  }
  assert.equal(all('.mac-account[aria-expanded]').length,3)
  assert.deepEqual(all('.mac-account:not([aria-expanded])').map(b=>b.textContent),['연락처','캘린더'])
  assert.equal(all('[data-folder]').length,20)
  assert.ok(all('[role=option]').length>0&&all('[role=option]').length<=16)
  assert.match(find('nav').textContent,/개인.*전시.*도록.*전체보관함/)
  if(scene.startsWith('ai-panel')){
    const chips=await wait(()=>all('.ai-confirm .ai-chips button').length===2&&all('.ai-confirm .ai-chips button'))
    assert.equal(all('.ai-user').length,2)
    assert.deepEqual(chips.map(b=>b.title),['김지윤 · 금요일 저녁 모임','박도현 · 봄 전시 준비 일정'])
    assert.equal(find('.ai-confirm strong').textContent,'보관 · 2통')
    assert.equal(count(),100)
    if(scene==='ai-panel-dark'){
      const approve=find('.ai-confirm .primary')
      assert.equal(approve.textContent,'보관')
      approve.click()
      await wait(()=>approve.disabled&&approve.textContent==='요청 전달됨')
      await wait(()=>count()===98)
      button('실행 취소').click()
      await wait(()=>count()===100)
      return
    }
    chips[0].click()
    await wait(()=>find('article')?.textContent.includes('금요일 저녁 모임'))
    chips[1].click()
    await wait(()=>find('article')?.textContent.includes('답사 당일'))
    // A hub proposal is optional. Discard the conversation without accepting it.
    button('새 대화').click()
    await wait(()=>!find('.ai-confirm'))
    // Opening a reference switches to the originating account and all categories.
    find('aside button[title="받은 편지함"]').click()
    button('우선 순위').click()
    await wait(()=>count()===100)
    return
  }
  if(scene==='folder'){
    assert.equal(count(),5)
    assert.equal(find('h2').textContent,'전시')
    assert.equal(find('.mac-tabs'),null)
  }else if(base.startsWith('reader-invite')){
    const open=await wait(()=>find('.mail-invite-actions .reader-action:enabled'))
    assert.equal(open.textContent,'캘린더에서 보기')
    assert.match(find('.mail-invite').textContent,/초대: 봄 전시 답사 .*북촌 갤러리/)
    assert.match(find('.mail-files').textContent,/봄 전시 답사\.ics/)
    const responses=all('.mail-invite-actions [aria-pressed]')
    if(base==='reader-invite-cancel'){
      assert.match(find('.mail-invite b').textContent,/취소됨/)
      assert.match(find('.reader-text').textContent,/취소되었습니다/)
      assert.equal(responses.length,0)
      assert.equal(await intent(open,'calendar','event'),'event:visit')
    }else{
      const accepted=base==='reader-invite-accepted'
      assert.deepEqual(responses.map(b=>b.textContent),['수락','미정','거절'])
      assert.deepEqual(responses.map(b=>b.disabled),[accepted,false,false])
      assert.deepEqual(responses.map(b=>b.getAttribute('aria-pressed')),[String(accepted),'false','false'])
      if(accepted)assert.match(find('.mail-invite b').textContent,/내 응답 수락/)
      else assert.equal(find('.mail-invite b'),null)
      const action=accepted?1:scene.endsWith('-dark')?2:0
      const id=await intent(responses[action],'calendar','invite')
      assert.deepEqual(JSON.parse(id),{event_id:'event:visit',response:['ACCEPTED','TENTATIVE','DECLINED'][action]})
    }
  }else if(base==='reader-dates'){
    const pop=await wait(()=>find('.mail-date-pop[role=dialog]'))
    assert.deepEqual(all('.reader-text a[title="캘린더에 추가"]').map(a=>a.textContent),
      ['2027년 3월 12일 오후 2시부터 3시까지','2027년 3월 14일 오전 11시'])
    assert.match(pop.textContent,/2027년 3월 12일 .*오후 2:00~3:00.*북촌 갤러리/)
    const id=await intent(button('캘린더에 추가'),'calendar','new_event')
    assert.deepEqual(JSON.parse(id),{title:'봄 전시 준비 일정',location:'북촌 갤러리',from_mail_id:'home:t1-0',
      start:new Date(2027,2,12,14).toISOString(),end:new Date(2027,2,12,15).toISOString()})
    await wait(()=>!find('.mail-date-pop'))
  }else if(scene.startsWith('reader-html')){
    await wait(()=>button('원격 콘텐츠 로드')&&find('.reader-html')?.srcdoc.includes('data:image/png;base64,'))
    assert.ok(find('.reader-html').srcdoc.includes('<table'))
    assert.ok(!find('.reader-html').srcdoc.includes('https://example.org/map.png'))
    assert.equal(find('.mail-files'),null)
    button('원격 콘텐츠 로드').click()
    await wait(()=>!button('원격 콘텐츠 로드'))
    assert.equal(find('.reader-html').srcdoc.match(/data:image\/png;base64,/g).length,2)
    assert.ok(!find('.reader-html').srcdoc.includes('https://example.org/map.png'))
  }else if(scene.startsWith('reader-thread')){
    await wait(()=>all('.reader-summary').length===3)
    assert.equal(all('article').length,4)
    assert.match(find('.reader-summary').textContent,/이민서/)
    find('.reader-summary').click()
    await wait(()=>all('.reader-summary').length===2)
    assert.match(find('article[aria-current]').textContent,/사진도 가져가겠습니다/)
  }else if(scene.startsWith('reader-attachments')){
    await wait(()=>all('.file-save').length===5&&find('.file-icon img'))
    assert.equal(all('.file-icon img').length,1)
  }else if(scene.startsWith('quicklook')){
    await wait(()=>find('.mail-quicklook img'))
    button('이전 첨부 파일').click()
    await wait(()=>find('.mail-quicklook iframe'))
    button('닫기').click()
    await wait(()=>!find('.mail-quicklook'))
  }else if(scene==='search'){
    assert.equal(count(),20)
    assert.equal(find('input[type=search]').value,'전시')
    assert.ok(all('[role=option]').every(r=>r.textContent.includes('전시')))
  }else if(scene==='syncing'){
    const first=find('[role=option]')
    assert.equal(find('progress').value,23)
    assert.ok(button('삭제').disabled)
    await wait(()=>count()===101&&find('.mac-incoming'))
    assert.equal(all('[role=option]')[1],first)
    assert.equal(find('progress').value,24)
    await wait(()=>count()===102)
    assert.equal(all('[role=option]')[2],first)
    assert.equal(all('[role=option]').filter(n=>n.textContent.includes('새 소식')).length,2)
  }else{
    assert.equal(count(),100)
    await wait(()=>find('article'))
    assert.match(find('article').textContent,/답사 당일/)
    assert.equal(find('[aria-selected=true] .mac-sender strong').textContent,'박도현')
  }
})

test('메일에서 주소록 사본을 조회하고 앱 이동은 허브에 요청한다',async t=>{
  const {wait,find,button,intent}=await fixture(t)
  await intent(button('연락처'),'contacts','contacts')
  await intent(button('캘린더'),'calendar','calendar')
  const sender=await wait(()=>find('.reader-sender[title="dohyun@example.org"]'))
  sender.click()
  const open=await wait(()=>button('연락처에서 보기'))
  assert.equal(await intent(open,'contacts','contact'),'park')
})

test('주 보기에서 드래그 생성 후 반복 세 건을 유지하고 주간 회의 한 회차만 화요일로 옮긴다',async t=>{
  const {find,all,wait,button,window:w}=await fixture(t,'calendar-week')
  const mouse=(el,type,x,y)=>el.dispatchEvent(new w.MouseEvent(type,{bubbles:true,cancelable:true,clientX:x,clientY:y}))
  const blocks=title=>all('.fc-timegrid-event:not(.fc-event-mirror) .cal-block')
    .filter(el=>el.querySelector('strong').textContent===title)
  const check=(title,day,time)=>{
    const items=blocks(title)
    assert.equal(items.length,1,title)
    assert.equal(items[0].closest('.fc-timegrid-col').dataset.date,'2026-12-'+day)
    assert.equal(items[0].querySelector('time').firstChild.textContent,time)
  }
  const checkSeries=day=>{
    check('주간 회의',day,'오전 10:00')
    check('아침 수영',15,'오전 8:30')
    check('수채화 수업',16,'오후 2:00')
  }
  checkSeries(14)
  // Each column is 110px wide and each hour is 58px tall in calendarGeometry.
  const wed=find('.fc-timegrid-col[data-date="2026-12-16"]')
  mouse(wed,'mousedown',385,466)
  mouse(wed,'mousemove',385,481)
  mouse(wed,'mousemove',385,520)
  await wait(()=>find('.fc-event-mirror'))
  mouse(wed,'mouseup',385,520)
  const title=await wait(()=>find('.cal-editor .cal-title'))
  check('새로운 이벤트',16,'오전 8:00')
  checkSeries(14)
  title.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
  await wait(()=>!find('.cal-editor'))
  const meeting=blocks('주간 회의')[0]
  const originalKey=meeting.dataset.key
  mouse(meeting,'mousedown',165,588)
  mouse(meeting,'mousemove',180,588)
  mouse(meeting,'mousemove',275,588)
  await wait(()=>find('.fc-event-mirror'))
  mouse(meeting,'mouseup',275,588)
  const only=await wait(()=>find('dialog[open]')&&button('이 이벤트만 변경'))
  assert.ok(only===w.document.activeElement)
  assert.equal(w.getComputedStyle(find('.cal-scopes')).display,'flex')
  only.click()
  await wait(()=>!find('dialog[open]')&&!find('.fc-event-mirror'))
  checkSeries(15)
  check('새로운 이벤트',16,'오전 8:00')
  const moved=blocks('주간 회의')[0]
  assert.equal(moved.dataset.key,originalKey)
  moved.dispatchEvent(new w.MouseEvent('dblclick',{bubbles:true,detail:2}))
  await wait(()=>find('.cal-editor .cal-title')?.value==='주간 회의')
  assert.equal(find('.cal-editor [aria-label="시작 날짜"]').value,'2026. 12. 15.')
  assert.equal(find('.cal-editor [aria-label="시작 시각"]').value,'오전 10:00')
  assert.equal(find('.cal-error'),null)
})

for(const [scene,selector] of [
  ['calendar-popover','.cal-editor .cal-title'],['calendar-create','.cal-editor .cal-title'],
  ['calendar-month-more','.cal-more .cal-agenda-item'],['calendar-day-detail','.cal-day-detail .cal-title'],
  ['calendar-quick','.cal-quick small'],
])test('단독 검수 파일 '+scene,async t=>{
  const {find,wait}=await fixture(t,scene,true,false)
  await wait(()=>find(selector))
})

test('AI 요약, 별도 답장 창 요청, 검색 후 Esc 복귀',async t=>{
  const {doc,find,wait,fill,button,window,count}=await fixture(t)
  await wait(()=>find('article'))
  button('AI').click()
  await wait(()=>find('.mail-ai[aria-hidden=false]'))
  button('선택한 메일 요약').click()
  await wait(()=>find('.ai-answer')?.textContent.includes('참석 여부'))
  button('AI 패널 닫기').click()
  await wait(()=>find('.mail-ai[aria-hidden=true]'))
  window.dispatchEvent(new window.KeyboardEvent('keydown',{code:'KeyI',key:'i',altKey:true,metaKey:true}))
  await wait(()=>find('.mail-ai[aria-hidden=false]'))
  assert.match(find('.ai-answer').textContent,/참석 여부/)
  button('새 대화').click()
  await wait(()=>!find('.ai-answer'))
  button('AI').click()
  let request
  window.addEventListener('preview-compose',e=>{request=e.detail},{once:true})
  button('전체 답장').click()
  await wait(()=>request)
  assert.equal(button('초안 저장'),undefined)
  assert.equal(request.mode,'전체 답장')
  assert.equal(request.accountId,'home')
  assert.ok(request.sourceId)
  assert.equal(find('[role=dialog]'),null)
  const search=find('input[type=search]')
  fill(search,'전시')
  await wait(()=>count()===20)
  search.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
  await wait(()=>count()===100)
  assert.equal(search.value,'')
})

test('깃발 색, 보관, 폴더 이동 및 사이드바 단축키',async t=>{
  const {find,all,wait,button,count,window}=await fixture(t)
  await wait(()=>find('article'))
  button('깃발').click()
  await wait(()=>button('보라'))
  assert.equal(all('.mac-popover [data-flag]').length,7)
  button('보라').click()
  await wait(()=>find('[aria-selected=true] [data-flag="5"]'))
  button('보관').click()
  await wait(()=>count()===99)
  find('aside button[title=보관]').click()
  await wait(()=>find('h2')?.textContent==='보관'&&find('[role=option]')?.textContent.includes('박도현'))
  find('[role=option]').click()
  await wait(()=>find('article'))
  assert.match(find('article').textContent,/답사 당일/)
  button('이동').click()
  await wait(()=>button('개인 / 전시'))
  button('개인 / 전시').click()
  await wait(()=>!find('article')&&count()>0)
  find('aside button[title=전시]').click()
  await wait(()=>count()===6)
  window.dispatchEvent(new window.KeyboardEvent('keydown',{key:'s',metaKey:true,ctrlKey:true}))
  await wait(()=>find('aside').hidden)
  button('사이드바 보기').click()
  await wait(()=>!find('aside').hidden)
})

test('분류별 합계, 대화 전환과 계정별 즐겨찾기',async t=>{
  const {all,find,wait,button,count}=await fixture(t)
  const open=async label=>{
    button(label).click()
    await wait(()=>find('.mac-tabs [aria-pressed=true]')?.getAttribute('aria-label')===label)
    return count()
  }
  const total=await open('모든 메일')
  const groups=[]
  for(const tab of ['우선 순위','쇼핑','업데이트','프로모션'])groups.push(await open(tab))
  assert.ok(groups.every(n=>n>0))
  assert.equal(groups.reduce((a,b)=>a+b,0),total)
  await open('우선 순위')
  button('더보기').click()
  await wait(()=>button('대화별로 구성'))
  button('대화별로 구성').click()
  await wait(()=>count()===112)
  assert.equal(find('.mac-badge'),null)
  button('받은 편지함 펼치기').click()
  await wait(()=>all('aside button[title="디자인 스튜디오"]').length===1)
  find('aside button[title="디자인 스튜디오"]').click()
  await wait(()=>count()>0&&count()<100)
  assert.equal(find('[aria-current] button[title]')?.title,'디자인 스튜디오')
  assert.equal(find('h2').textContent,'받은 편지함')
})
