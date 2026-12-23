import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {desktopIntent,runDesktop,stageDesktop} from '../../openclaude/src/local/desktop.mjs'
import {render,formats} from '../../visual/documents.mjs'
import {launch} from '../../visual/runtime.mjs'

const root=fileURLToPath(new URL('../../',import.meta.url))
const bundled=existsSync(root+'addons/coupang/index.mjs')
test('generic desktop hooks work with no vendor package',()=>{
  const intent=s=>desktopIntent(s,[])
  assert.equal(intent('통계 보여줘').key,'stats')
  assert.equal(intent('출력해줘').op,'view')
  assert.equal(intent('이 자료를 엑셀로 저장해줘').format,'xlsx')
  assert.equal(intent('저장해줘').format,'pdf')
  assert.equal(intent('data.json 열어줘').file,'data.json')
  assert.equal(intent('https://example.org/ 보여줘').op,'open')
  assert.equal(intent('웹페이지 출력해줘 기능을 개발해'),undefined)
  assert.equal(intent('쿠팡에서 허브 검색해줘'),undefined)
  assert.equal(intent('/life watch topic 3 주제').minutes,3)
})

test('hooks send only one authorized request, no history of private rows, save keeps the selected data',async t=>{
  const endpoint='http://127.0.0.1:3000/random/desktop/'
  let payload
  t.mock.method(globalThis,'fetch',async(_,opts)=>{
    payload=JSON.parse(opts.body)
    return Response.json({message:'확인',count:2,id:'stats',rows:[{title:'hidden'}]})
  })
  const ref=stageDesktop(desktopIntent('통계 보여줘',[]))
  const answer=await runDesktop(ref,[],endpoint)
  assert.doesNotMatch(answer,/hidden/)
  assert.equal('previous' in payload,false)
  assert.match(await runDesktop(ref,[],endpoint),/만료/)
  await runDesktop(stageDesktop(desktopIntent('저장해줘',[])),[],endpoint)
  assert.equal(payload.key,'stats')
  assert.equal(payload.format,'pdf')
})

test('shipped providers route independently and only specific login requests open sign-in',{skip:!bundled},()=>{
  const plugins=['coupang','naver','match'].map(id=>{
    const p=JSON.parse(readFileSync(root+'addons/'+id+'/plugin.json'))
    return {...p,match:new RegExp(p.trigger,'i')}
  })
  assert.equal(desktopIntent('맥북 듀얼 HDMI 제품좀 찾아줘',plugins).selector,'shop')
  assert.equal(desktopIntent('네이버 쇼핑에 로그인 후 HDMI 검색해줘',plugins).interactive,true)
  assert.equal(desktopIntent('쿠팡에서 HDMI 검색해줘',plugins).selector,'coupang')
})

test('a failed lookup cannot display or export a stale report',async t=>{
  let calls=0
  t.mock.method(globalThis,'fetch',async()=>{
    calls++
    return Response.json(calls===1?{count:1,id:'abcdef123456',message:'조회 완료'}:{message:'조회 실패'})
  })
  const run=s=>runDesktop(stageDesktop(desktopIntent(s,[])),[],'http://127.0.0.1:3000/random/desktop/')
  await run('/life query source test')
  await run('/life query source empty')
  assert.match(await run('보여줘'),/직전 검색/)
  assert.match(await run('검색 결과 저장해줘'),/직전 검색/)
  assert.equal(calls,2)
  await run('/life view abcdef123456')
  assert.equal(calls,3)
})

test('collect using the search field, skip ads and untrusted links and retain verifiable matches',{skip:!bundled},async t=>{
  const {site}=await import('../../addons/coupang/index.mjs')
  const {keywords,searchPage}=await import('../../addons/_shared/shop.mjs')
  const {default:rank}=await import('../../addons/match/index.mjs')
  const {browser}=await launch()
  t.after(()=>browser.close())
  const page=await browser.newPage()
  const urls=[]
  await page.route('**/*',async r=>{
    const url=new URL(r.request().url())
    urls.push(url)
    const list=['USB HDMI','HDMI mac','HDMI mac basic','광고 HDMI'].map((title,i)=>
      '<li class="search-product"><a href="/vp/products/'+i+'?tracking=1"><span class=name>'+title+'</span></a>'+
      '<span class=price-value>19,500원</span>'+(i===3?'<span aria-label="광고"></span>':'')+'</li>').join('')
    await r.fulfill({contentType:'text/html;charset=utf-8',body:url.search?list:'<form action="/search"><input name=q></form>'})
  })
  const query='+HDMI mac -basic'
  const {rows}=await searchPage(page,site,'coupang',keywords(query))
  assert.equal(urls[1].searchParams.get('q'),'HDMI mac')
  assert.equal(rows.length,3)
  const ranked=rank({query,rows}).rows
  assert.equal(ranked[0].title,'HDMI mac')
  assert.equal(ranked.length,2)
  assert.equal(ranked[0].value,'19,500원')
  assert.doesNotMatch(ranked[0].url,/tracking/)
  assert.throws(()=>keywords('someone@example.org'))
})

test('document module renders six formats with safe text in spreadsheets and HTML',async()=>{
  const rows=[{source:'자료',title:'=1+1',value:'<script>bad()</script>',url:'https://example.org'}]
  for(const fmt of formats){
    const b=await render(fmt,rows)
    assert.ok(b.length>20)
    if(fmt==='xlsx')assert.equal(b.toString('ascii',0,2),'PK')
    if(fmt==='pdf')assert.equal(b.toString('ascii',0,4),'%PDF')
    if(fmt==='html')assert.doesNotMatch(b.toString(),/<script>/)
    if(fmt==='csv')assert.match(b.toString(),/'=1/)
  }
})
test('mail importer retains dated invitations without untrusted email body or floating dates',{skip:!existsSync(root+'addons/google-mail/index.mjs')},async()=>{
  const {invitations}=await import('../../addons/google-mail/index.mjs')
  const data='BEGIN:VEVENT\r\nUID:1\r\nDTSTART:20260701T123000Z\r\nSUMMARY:Session\r\nDESCRIPTION:private\r\nEND:VEVENT'
  const rows=invitations(data)
  assert.equal(rows[0].start,'2026-07-01T12:30:00Z')
  assert.doesNotMatch(JSON.stringify(rows),/private/)
  assert.deepEqual(invitations(data.replace('123000Z','123000')),[])
})
