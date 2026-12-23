import {mkdir} from 'node:fs/promises'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {appFor,bundle,scenes} from './bundle.mjs'
import {png} from './fixtures.mjs'

const out=fileURLToPath(new URL('../.local/preview/',import.meta.url))
await mkdir(out,{recursive:true})
const pages=await bundle()
if(process.argv.includes('--html-only')){
  console.log(`검수 장면 ${scenes.length}개를 저장했습니다. ${out}`)
  process.exit(0)
}

const {launch}=await import('../../../visual/runtime.mjs')
const origins=Object.values(pages).map(path=>pathToFileURL(path).href)
const counts={inbox:100,'inbox-dark':100,folder:5,search:20}
let browser
try {
  browser=(await launch()).browser
  const page=await browser.newPage({viewport:{width:1200,height:800},locale:'ko-KR',colorScheme:'light',timezoneId:'Asia/Seoul'})
  page.setDefaultTimeout(10000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',event=>{if(event.type()==='error')errors.push(event.text())})
  await page.route('**/*',route=>{
    const url=route.request().url()
    if(url.startsWith('blob:')||origins.includes(url.split('?')[0]))return route.continue()
    errors.push(url)
    return route.abort()
  })
  for(const scene of scenes){
    const base=scene.replace(/-dark$/,'')
    await page.setViewportSize(base.startsWith('settings-')?{width:680,height:({'settings-general':408,'settings-accounts':510,'settings-rules':486})[base]}:scene.startsWith('compose-')?{width:800,height:640}:base==='calendar-week-narrow'?{width:900,height:640}:
      base==='calendar-day-detail'?{width:1600,height:900}:{width:1200,height:800})
    await page.emulateMedia({colorScheme:scene.endsWith('-dark')?'dark':'light'})
    await page.goto(pathToFileURL(pages[appFor(scene)]).href+'?'+scene)
    if(base.startsWith('settings-')){
      await page.locator(base==='settings-rules'?'.pref-rules input':base==='settings-accounts'?'.pref-list button':'.pref-options select').first().waitFor()
    }else if(scene.startsWith('compose-')){
      await page.locator('.mc-body .tiptap').waitFor()
      await page.locator('.mc-signature').waitFor()
      assert.equal(await page.locator('.mc-chip').count(),scene==='compose-new'?0:3)
      if(scene==='compose-format')await page.getByRole('toolbar',{name:'포맷 막대'}).waitFor()
      if(scene==='compose-reply'||scene==='compose-dark')await page.locator('.tiptap blockquote').waitFor()
    }else if(scene.startsWith('calendar-')){
      const cal = page.locator('.cal-engine')
      await cal.locator('.fc-view').waitFor()
      const visit=cal.locator('.cal-block[data-id="sample-1"]')
      const field=name=>page.locator('.cal-info').getByLabel(name,{exact:true}).inputValue()
      if(base==='calendar-year'){
        await cal.locator('.cal-heat-3').first().waitFor()
        assert.equal(await cal.locator('.fc-multimonth-month').count(),12)
      }else if(base.startsWith('calendar-month')){
        await cal.locator('.fc-daygrid-more-link').first().waitFor()
        assert.equal(await cal.locator('td.fc-daygrid-day').count(),42)
      }else{
        await visit.waitFor()
        await cal.locator('.fc-timegrid-now-indicator-arrow').waitFor()
      }
      if(base==='calendar-event')assert.equal(await field('제목'),'봄 전시 답사')
      if(base==='calendar-popover'){
        await visit.click()
        await cal.locator('.cal-selected').waitFor()
        assert.equal(await page.locator('.cal-info').count(),0)
        await visit.dblclick()
        await page.locator('.cal-editor').waitFor()
        assert.equal(await field('제목'),'봄 전시 답사')
        assert.equal(await field('시작 시각'),'오전 10:00')
      }
      if(base==='calendar-create'){
        const col=await cal.locator('.fc-timegrid-col[data-date="2026-12-16"]').boundingBox()
        const slot=await cal.locator('.fc-timegrid-slot-lane[data-time="12:00:00"]').boundingBox()
        const x=col.x+col.width/2
        await page.mouse.move(x,slot.y+2)
        await page.mouse.down()
        await page.mouse.move(x,slot.y+slot.height*4-2,{steps:10})
        await cal.locator('.fc-event-mirror').waitFor()
        assert.equal(await cal.locator('.fc-event-mirror time').textContent(),'오후 12:00 – 오후 1:00')
        await page.mouse.up()
        await page.waitForFunction(()=>document.activeElement?.matches('.cal-editor .cal-title'))
        assert.equal(await field('제목'),'새로운 이벤트')
        assert.equal(await field('시작 날짜'),'2026. 12. 16.')
        assert.equal(await field('종료 시각'),'오후 1:00')
        assert.ok(await page.locator('.cal-title').evaluate(el=>el.selectionStart===0&&el.selectionEnd===el.value.length))
      }
      if(['calendar-popover','calendar-create'].includes(base)){
        const popup=await page.locator('.cal-editor').boundingBox()
        const anchor=await cal.locator('.cal-selected').boundingBox()
        assert.equal(popup.width,320)
        assert.ok(popup.x>=0&&popup.x+popup.width<=1200&&popup.y>=0&&popup.y+popup.height<=800)
        assert.ok(popup.x>=anchor.x+anchor.width||popup.x+popup.width<=anchor.x)
      }
      if(base==='calendar-month-more'){
        const cell=cal.locator('td[data-date="2026-12-19"]')
        await cell.locator('.fc-daygrid-more-link').click()
        await page.locator('.cal-more').waitFor()
        assert.match(await page.locator('.cal-more header').textContent(),/12월 19일 토요일/)
        const rect=await cell.boundingBox()
        const popup=await page.locator('.cal-more').boundingBox()
        assert.ok(popup.x+popup.width<=rect.x||popup.x>=rect.x+rect.width)
      }
      if(base==='calendar-day-detail'){
        assert.equal(await page.locator('.cal-mini').count(),1)
        assert.ok(await page.locator('.cal-day-detail [data-busy=true]').count()>0)
        await visit.click()
        await page.locator('.cal-day-detail .cal-info').waitFor()
        assert.equal(await field('위치'),'북촌 갤러리')
      }
      if(base==='calendar-week-narrow'){
        assert.deepEqual(page.viewportSize(),{width:900,height:640})
        assert.equal(await cal.locator('.fc-col-header-cell').count(),7)
        assert.equal(await page.locator('.cal-info').count(),0)
      }
      if(base==='calendar-quick'){
        await page.keyboard.press('Alt+Meta+n')
        await page.locator('.cal-quick input').fill('내일 오후 3시 치과')
        await page.locator('.cal-quick small').waitFor()
        assert.match(await page.locator('.cal-quick small').textContent(),/12월 20일 일요일 오후 3:00/)
      }
      if(base==='calendar-day-detail'||base==='calendar-week-narrow'){
        await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
        assert.deepEqual(await cal.locator('.cal-block').evaluateAll(blocks=>blocks.flatMap(block=>{
          const rect=block.getBoundingClientRect()
          return Array.from(block.children).filter(row=>row.offsetHeight&&row.getBoundingClientRect().bottom>rect.bottom+.5)
            .map(row=>row.textContent)
        })),[])
      }
    }else if(scene.startsWith('contacts')){
      await page.locator('.ab-window [role=listbox]').waitFor()
      if(scene==='contacts-search'){
        await page.locator('[role=option] mark').first().waitFor()
        assert.equal(await page.getByLabel('연락처 검색').inputValue(),'ㄱㅁ')
      }else assert.equal(await page.locator('.ab-window [role=listbox]').getAttribute('data-count'),'200')
      if(scene==='contacts-edit')await page.locator('#ab-edit').waitFor()
      if(scene==='contacts-import')await page.getByText('6명 가져오기 · 중복 2명 병합').waitFor()
      await page.evaluate(()=>Promise.all(Array.from(document.images,i=>i.decode())))
    }else if(scene==='empty'){
      await page.getByLabel('메일 주소').waitFor()
      assert.equal(await page.locator('aside').count(),0)
    }else{
      await page.locator('[data-folder]').first().waitFor()
      assert.equal(await page.locator('[data-folder]').count(),20)
      if(scene==='syncing'){
        await page.locator('.mac-sync progress').waitFor()
        await page.getByRole('option',{name:/새 소식 1 ·/}).waitFor()
        await page.waitForFunction(()=>!document.querySelector('.mac-incoming'))
        assert.ok(Number(await page.getByRole('listbox').getAttribute('data-count'))>100)
      }else{
        await page.locator('[role=listbox][data-count="'+(counts[scene]??100)+'"]').waitFor()
      }
      if(base==='ai-panel')await page.locator('.ai-confirm .ai-chips button').nth(1).waitFor()
      if(scene.startsWith('inbox')||scene==='search')await page.locator('article').first().waitFor()
      if(base.startsWith('reader-invite')){
        await page.locator('.mail-invite .reader-action:enabled').waitFor()
        const responses=page.locator('.mail-invite-actions [aria-pressed]')
        if(base==='reader-invite-cancel'){
          assert.equal(await responses.count(),0)
          assert.match(await page.locator('.mail-invite b').textContent(),/취소됨/)
        }else{
          assert.deepEqual(await responses.allTextContents(),['수락','미정','거절'])
          assert.equal(await responses.first().isDisabled(),base==='reader-invite-accepted')
        }
      }
      if(base==='reader-dates'){
        await page.getByRole('dialog',{name:'캘린더에 추가'}).waitFor()
        assert.equal(await page.locator('.reader-text a[title="캘린더에 추가"]').count(),2)
      }
      if(scene.startsWith('reader-html')){
        await page.getByText('원격 콘텐츠 로드').waitFor()
        await page.frameLocator('.reader-html').locator('img[src^="data:"]').waitFor()
      }
      if(scene.startsWith('reader-thread'))await page.locator('.reader-summary').nth(2).waitFor()
      if(scene.startsWith('reader-attachments')){
        await page.locator('.mail-files li').nth(4).waitFor()
        await page.locator('.file-icon img').waitFor()
      }
      if(scene.startsWith('quicklook'))await page.locator('.mail-quicklook img').waitFor()
      await page.evaluate(()=>Promise.all(Array.from(document.images,i=>i.decode())))
      const rendered=await page.getByRole('option').count()
      assert.ok(rendered>=5 && rendered<25,scene+' '+rendered)
    }
    await page.evaluate(()=>document.fonts.ready)
    await page.mouse.move(0,0)
    const path=resolve(out,scene+'.png')
    await page.screenshot({path,animations:'disabled'})
    if(base==='calendar-month'){
      const time=page.locator('.cal-line time').first()
      await page.setViewportSize({width:900,height:640})
      await time.waitFor({state:'hidden'})
      await page.setViewportSize({width:1600,height:900})
      await page.locator('.cal-line time:visible').first().waitFor()
      await page.locator('td[data-date="2026-12-09"] .fc-daygrid-day-frame').dblclick({position:{x:12,y:8}})
      assert.equal(await page.locator('.cal-editor .cal-title').inputValue(),'새로운 이벤트')
      assert.equal(await page.locator('.cal-editor [aria-label="시작 날짜"]').inputValue(),'2026. 12. 9.')
      assert.equal(await page.locator('.cal-editor .cal-time').count(),0)
    }
    if(base==='calendar-month-more'){
      await page.locator('.cal-more .cal-agenda-item').filter({hasText:'봄 전시 답사'}).dblclick()
      assert.equal(await page.locator('.cal-editor .cal-title').inputValue(),'봄 전시 답사')
    }
    if(base==='calendar-quick'){
      await page.locator('.cal-quick input').press('Enter')
      assert.equal(await page.locator('.cal-editor .cal-title').inputValue(),'치과')
      assert.equal(await page.locator('.cal-editor [aria-label="시작 시각"]').inputValue(),'오후 3:00')
    }
    if(base==='calendar-popover'){
      await page.keyboard.press('Escape')
      await page.locator('.cal-editor').waitFor({state:'detached'})
      const visit=page.locator('.cal-block[data-id="sample-1"]')
      const rect=await visit.boundingBox()
      const quarter=await page.locator('.fc-timegrid-slot-lane[data-time="10:00:00"]').boundingBox()
      await page.mouse.move(rect.x+20,rect.y+8)
      await page.mouse.down()
      await page.mouse.move(rect.x+20,rect.y+8+quarter.height*2,{steps:8})
      await page.locator('.fc-event-mirror').waitFor()
      assert.equal(await page.locator('.fc-event-mirror time').textContent(),'오전 10:30 – 오후 12:00')
      const source=page.locator('.fc-timegrid-event-harness .cal-source')
      assert.ok(await source.evaluate(el=>getComputedStyle(el).visibility==='visible'&&Number(getComputedStyle(el).opacity)<.5))
      assert.ok(await page.locator('.fc-event-mirror').evaluate(el=>getComputedStyle(el).opacity==='1'&&getComputedStyle(el).boxShadow!=='none'))
      await page.mouse.up()
      await page.locator('.fc-event-mirror').waitFor({state:'detached'})
      await visit.dblclick()
      assert.equal(await page.locator('.cal-editor [aria-label="시작 시각"]').inputValue(),'오전 10:30')
    }
    if(scene==='contacts-edit'){
      // Exercise the real browser codec after capturing the unmodified editor.
      await page.getByLabel('사진 파일').setInputFiles({
        name:'가로.png',mimeType:'image/png',buffer:Buffer.from(png(),'base64')
      })
      await page.locator('#ab-edit img[src^="data:image/jpeg;"]').waitFor()
      await page.getByRole('button',{name:'완료'}).click()
      const saved=page.locator('article .ab-portrait img[src^="data:image/jpeg;"]')
      await saved.waitFor()
      assert.deepEqual(await saved.evaluate(async img=>{
        await img.decode()
        return [img.naturalWidth,img.naturalHeight]
      }),[256,256])
    }
    assert.deepEqual(errors,[])
    console.log(path)
  }
} finally {
  await browser?.close()
}
