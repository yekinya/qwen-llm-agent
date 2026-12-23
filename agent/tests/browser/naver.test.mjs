import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {desktopIntent} from '../../openclaude/src/local/desktop.mjs'
import {launch} from '../../visual/runtime.mjs'

const shipped=['naver','naver-web','match'].every(id=>existsSync(new URL('../../addons/'+id+'/index.mjs',import.meta.url)))
test('general and shopping queries go to the requested source, not other providers',{skip:!shipped},()=>{
  const plugins=['naver','naver-web','match'].map(id=>{
    const p=JSON.parse(readFileSync(new URL('../../addons/'+id+'/plugin.json',import.meta.url)))
    return {...p,match:new RegExp(p.trigger,'i')}
  })
  const intent=s=>desktopIntent(s,plugins)
  for(const text of ['네이버에서 USB 허브 검색해줘','네이버 검색 USB 허브','네이버에서 USB 허브 검색 좀 해줘']){
    const result=intent(text)
    assert.equal(result.selector,'naver-web')
    assert.equal(result.query,'USB 허브')
    assert.equal(result.interactive,false)
  }
  const shop=intent('네이버 쇼핑 페이지에서 맥북에 듀얼모니터로 모니터 두대를 붙여서 각각 확장으로 쓸수있는 모니터 젠더 제품좀 찾아줘')
  assert.equal(shop.selector,'naver')
  assert.equal(shop.query,'맥북 듀얼모니터 모니터 확장 젠더')
  assert.equal(intent('네이버에서 로그인 후 카페 글 찾아봐').interactive,true)
  assert.equal(intent('네이버 검색 좀 해줘').op,'help')
  assert.equal(intent('네이버 검색 실패했어. 이유를 봐줘'),undefined)
  assert.equal(intent('네이버에서 검색하지 마'),undefined)
  assert.equal(intent('네이버 검색 기능을 개발해줘'),undefined)
  assert.equal(desktopIntent('네이버 검색 꽃',[]),undefined)
})

test('a blocked storefront can only offer labeled public direct links, never downgrade login',{skip:!shipped},async t=>{
  const {products,site}=await import('../../addons/naver/index.mjs')
  const {integrated}=await import('../../addons/_shared/naver.mjs')
  const {keywords}=await import('../../addons/_shared/shop.mjs')
  const {browser}=await launch()
  t.after(()=>browser.close())
  const page=await browser.newPage()
  let integratedRequests=0
  await page.route('**/*',async r=>{
    const url=new URL(r.request().url())
    if(url.hostname==='shopping.naver.com')return r.fulfill({status:405,body:'Complete security verification'})
    assert.equal(url.hostname,'search.naver.com')
    assert.equal(url.searchParams.get('query'),'USB 허브')
    integratedRequests++
    const products=['smartstore.naver.com/goods/products/123','brand.naver.com/shop/products/456',
      'evil.org/products/333','ader.naver.com/test','cr3.shopping.naver.com/searchGate'].map((path,i)=>
      '<article><div><a href="https://'+path+'?ref=test">USB 허브 '+i+'</a></div>'+
      (i===1?'<span aria-label="광고"></span>':'')+
      '할인 전 판매가 24,900원 할인 12,900원 배송비 3,000원</article>').join('')
    await r.fulfill({contentType:'text/html;charset=utf-8',body:'<div id="main_pack">'+products+
      '<a href="https://example.org/news/3" data-heatmap-target="articleSourceJSX_createdDate"><span class="sds-comps-text-ellipsis-1">2026.09.28.</span></a>'+
      '<a class="title_link" href="https://example.org/news/3?tracking=123">USB 허브 설명</a>'+
      '<a class="title_link" href="https://127.0.0.1/secret">로컬 주소</a></div>'})
  })
  const filter=keywords('USB 허브')
  const privateSearch=await products(page,site,'naver',filter,true)
  assert.match(privateSearch.status,/접근 제한/)
  assert.equal(integratedRequests,0)
  const result=await products(page,site,'naver',filter,false)
  assert.match(result.status,/접근 제한.*통합검색/)
  assert.equal(result.rows.length,1)
  assert.equal(result.rows[0].url,'https://smartstore.naver.com/goods/products/123')
  assert.equal(result.rows[0].value,'12,900원')
  const {default:rank}=await import('../../addons/match/index.mjs')
  assert.match(rank({query:'USB 허브',rows:result.rows}).rows[0].summary,/통합검색에서 확인/)
  const web=await integrated(page,site,'naver-web',filter,false)
  assert.equal(web.rows.length,1)
  assert.equal(web.rows[0].title,'USB 허브 설명')
  assert.equal(web.rows[0].url,'https://example.org/news/3')
  assert.equal(integratedRequests,2)
})
