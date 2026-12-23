import {launch} from '../../visual/runtime.mjs'
import {checkedUrl} from '../../visual/reader.mjs'
import {mask} from '../../openclaude/src/local/privacy.mjs'
import {keywords,siteAllowed} from './shop.mjs'

// Site adapters supply fixed HTTPS origins and a title selector. A query
// cannot turn into a destination, executable script or sign-in operation.
export async function publicResults(site,{query}){
  const terms=keywords(query).terms
  const url=checkedUrl(site.url)
  url.searchParams.set(site.param,terms)
  const {browser}=await launch()
  try{
    const ctx=await browser.newContext({acceptDownloads:false,serviceWorkers:'block'})
    await ctx.route('**/*',route=>{
      const r=route.request()
      const allowed=r.method()==='GET' && siteAllowed(r.url(),site.domains) &&
        (r.isNavigationRequest()?r.url()===url.href:['script','stylesheet'].includes(r.resourceType()))
      return allowed?route.continue():route.abort()
    })
    const page=await ctx.newPage()
    const response=await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:12000})
    const current=new URL(page.url())
    if([401,403,429].includes(response?.status())||/unusual traffic|security verification|비정상적인 트래픽/i.test(
      (await page.locator('body').innerText({timeout:1000}).catch(()=>'')).slice(0,500)))
      return {status:'사이트에서 직접 확인 필요',code:'challenge',rows:[]}
    if(!response?.ok()||current.origin!==url.origin||current.pathname!==url.pathname||
        current.searchParams.get(site.param)!==terms)
      return {status:'검색 페이지 응답 미확인',code:'unavailable',rows:[]}
    const anchors=page.locator(site.selector)
    await anchors.first().waitFor({state:'visible',timeout:4500}).catch(()=>{})
    if(await page.locator('form[action*="captcha"],iframe[src*="captcha"],#captcha').count())
      return {status:'사이트에서 직접 확인 필요',code:'challenge',rows:[]}
    const raw=await anchors.evaluateAll(ns=>ns.slice(0,40).flatMap(n=>{
      const a=n.closest('a')
      if(!a||!n.getClientRects().length||n.closest('[data-text-ad], [data-ad], [aria-label="광고"],ytd-ad-slot-renderer'))return []
      return [{title:n.innerText||a.title,href:a.href}]
    }))
    const seen=new Map()
    for(const {title,href} of raw){
      try{
        const target=site.canonical(checkedUrl(href))
        const text=title.replace(/[\p{Cc}\p{Cf}\s]+/gu,' ').trim()
        if(!target||!text||mask(text)!==text||mask(decodeURIComponent(target))!==decodeURIComponent(target))continue
        seen.set(target,{title:text.slice(0,180),url:target,summary:site.summary})
      }catch{}
    }
    const rows=[...seen.values()].slice(0,12)
    return {status:rows.length?'원문 링크 확인':'검색 결과 미확인',rows}
  }finally{await browser.close()}
}
