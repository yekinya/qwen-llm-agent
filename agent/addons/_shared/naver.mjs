import {mask} from '../../openclaude/src/local/privacy.mjs'
import {checkedUrl} from '../../visual/reader.mjs'
import {productRows} from './shop.mjs'

export const naverSession={
  domains:['naver.com','pstatic.net','naver.net'],
  loginDomains:['nid.naver.com'],
  active:async context=>(await context.cookies('https://www.naver.com')).some(c=>c.name==='NID_AUT'),
  async authenticate(page,context){
    await page.goto('https://nid.naver.com/nidlogin.login',{waitUntil:'domcontentloaded',timeout:15000})
    for(let i=0;i<240;i++){
      if(await naverSession.active(context))return true
      await page.waitForTimeout(500)
    }
    return false
  }
}

export async function integrated(page,site,source,filter,products){
  const url=new URL('https://search.naver.com/search.naver')
  url.searchParams.set('query',filter.terms)
  const response=await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:12000})
  const target=new URL(page.url())
  if(!response?.ok()||target.origin!==url.origin||target.pathname!==url.pathname||
    target.searchParams.get('query')!==filter.terms)
    return {rows:[],status:'통합검색 응답 확인 실패'}
  const root=page.locator('#main_pack')
  if(!await root.count())return {rows:[],status:'통합검색 결과 영역 확인 실패'}
  // Naver varies CSS class names. Prefer destination, heading semantics and
  // a price in the same card. No clicks, ad redirects or derived product IDs.
  const raw=await root.locator('a[href^="https://"]').evaluateAll((nodes,products)=>{
    const rows=[]
    for(const a of nodes.slice(0,650)){
      if(!a.getClientRects().length||a.closest('[data-ad],[aria-label="광고"],.ad_section,.power_link'))continue
      const title=a.innerText.split('\n')[0].trim()
      if(title.length<3||title.length>180)continue
      if(products){
        if(!/^(?:(?:smartstore|brand)\.naver\.com|(?:search\.)?shopping\.naver\.com)$/.test(a.hostname)||
          !/\/(?:products|catalog)\/\d+\/?$/.test(a.pathname))continue
        const card=a.parentElement?.parentElement
        if(!card||card.querySelector('[aria-label="광고"]')||/(^|\n)광고(\n|$)/.test(card.innerText))continue
        const links=[...card.querySelectorAll('a[href]')].filter(b=>/\/(?:products|catalog)\//.test(b.pathname))
        const label=links.every(b=>b.pathname===a.pathname)?
          card.innerText.split(title).at(-1).split(/배송|적립|쿠폰/)[0]:''
        const price=label.match(/[\d,]+\s*원/g)?.at(-1)
        rows.push({title,price:price?.replace(/\s/g,''),url:a.href})
      }else if(a.matches('.title_link,.title_tit,.news_tit,.link_tit,[role=heading]')||
        a.querySelector('h2,h3,[role=heading]')||
        (/^\.(?:link|tit|title)$/.test(a.dataset.heatmapTarget)&&a.querySelector('.sds-comps-text-ellipsis-1'))){
        if(/^(?:ad\w*|search|nid|help|keep|m\.search|cr\d+\.shopping)\.naver\.com$/.test(a.hostname))continue
        if(!a.pathname.slice(1)&&!a.search)continue
        rows.push({title,url:a.href})
      }
    }
    return rows
  },products)
  if(products){
    const rows=productRows(raw,site,source).map(row=>({...row,summary:'통합검색에서 확인 · 상세 사양 확인 필요'}))
    return {rows,status:rows.length?'통합검색에서 상품 링크 확인 · 상세 사양 미확인':'통합검색에서 상품 링크 미확인'}
  }
  const seen=new Map()
  for(const item of raw){
    try{
      const u=checkedUrl(item.url)
      for(const k of [...u.searchParams.keys()])if(!/^(?:id|no|oid|aid|docId|articleid|logNo|idxno|v)$/i.test(k))u.searchParams.delete(k)
      if(mask(item.title)!==item.title||mask(u.href)!==u.href||seen.has(u.href))continue
      seen.set(u.href,{title:item.title,url:u.href,summary:'통합검색 결과 · 본문 미확인'})
    }catch{}
  }
  const rows=[...seen.values()].slice(0,12)
  return {rows,status:rows.length?'통합검색에서 원문 링크 확인':'통합검색에서 원문 링크 미확인'}
}
