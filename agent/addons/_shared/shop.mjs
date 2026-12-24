import {visibleBrowser,launch} from '../../visual/runtime.mjs'
import {mask,risk} from '../../openclaude/src/local/privacy.mjs'

const clean = s=>mask(String(s||'').replace(/[\p{Cc}\p{Cf}\s]+/gu,' ').trim()).slice(0,180)
export const siteAllowed=(raw,domains)=>{
  try{
    const u=new URL(raw)
    return u.protocol==='https:' && !u.port && !u.username && !u.password &&
      domains.some(d=>u.hostname===d || u.hostname.endsWith('.'+d))
  }catch{return false}
}

export function keywords(query){
  if(typeof query!=='string' || query.length>220 || !query.trim() || mask(query)!==query ||
    risk(query)>=2 || /https?:|@|\[private|[<>{}\p{Cc}]/iu.test(query)) throw Error('private')
  // +required and -excluded are local filters, never search operators.
  const words=query.trim().normalize('NFC').split(/\s+/)
  const negative=words.filter(w=>w.startsWith('-')).map(w=>w.slice(1).toLowerCase())
  const required=words.filter(w=>w.startsWith('+')).map(w=>w.slice(1).toLowerCase())
  const tokens=words.filter(w=>!w.startsWith('-')).map(w=>w.replace(/^\+/,'')).filter(Boolean)
  if(!tokens.length)throw Error('empty')
  return {terms:tokens.join(' '),tokens:tokens.map(w=>w.toLowerCase()),negative,required}
}

export function productRows(raw,site,source){
  const found=new Map()
  for (const row of raw){
    const title=clean(row.title)
    if(title.length<3 || title.includes('[private:') || row.ad)continue
    if(!siteAllowed(row.url,[site.domains[0]]))continue
    const url=new URL(row.url)
    // Drop affiliate redirects, tracking IDs, user-specific and search parameters.
    if(!/\/(?:products?|catalog|product|items?)\/[a-zA-Z0-9_-]+(?:\/|$)/i.test(url.pathname))continue
    url.hash='';url.search=''
    const price=clean(row.price).match(/\d[\d,]*\s*원/)?.[0]||'미확인'
    if(!found.has(url.href))found.set(url.href,{source,title,value:price,url:url.href,summary:'상세 사양 확인 필요'})
  }
  return [...found.values()].slice(0,24)
}

export async function searchPage(page,site,source,filter){
  const response=await page.goto(site.home,{waitUntil:'domcontentloaded',timeout:14000})
  if(!response?.ok())return {status:'HTTP '+(response?.status()||0),rows:[]}
  if(!siteAllowed(page.url(),[site.domains[0]]))return {status:'서비스 오류 페이지 또는 외부 이동',rows:[]}
  const field=page.locator(site.search).filter({visible:true}).first()
  await field.waitFor({timeout:6000})
  if(!siteAllowed(page.url(),[site.domains[0]]))throw Error()
  await field.fill(filter.terms)
  await field.press('Enter',{timeout:9000})
  await page.waitForFunction(([card,terms])=>{
    const query=new URL(location.href).searchParams
    return ['q','query','keyword'].some(k=>query.get(k)?.trim()===terms) &&
      !!document.querySelector(card)
  },[site.card,filter.terms],{timeout:12000})
  if(!siteAllowed(page.url(),[site.domains[0]]))throw Error()
  const raw=await page.locator(site.card).evaluateAll((nodes,s)=>nodes.slice(0,60).map(n=>{
    const link=n.querySelector(s.link)
    return {title:n.querySelector(s.title)?.innerText || link?.title,price:n.querySelector(s.price)?.innerText,
      url:link?.href,ad:!!n.querySelector('[aria-label="광고"],[class*="adBadge"],[class*="ad_badge"]') ||
        /(^|\n)광고(\n|$)/.test(n.innerText)}
  }),{title:site.title,price:site.price,link:site.link})
  const rows=productRows(raw,site,source)
  return {status:rows.length?'ok':'일치하는 상품과 원문 링크 미확인',rows}
}

export async function shop(site,{id:source,query,interactive:login},read=searchPage){
  if(login&&!site.authenticate)throw Error()
  const filter=keywords(query)
  const browser=login ? await visibleBrowser() : (await launch()).browser
  let page, signedIn=false
  try{
    const ctx=await browser.newContext({acceptDownloads:false,serviceWorkers:'block'})
    await ctx.route('**/*',route=>{
      const req=route.request()
      const domains=site.domains
      const allow=siteAllowed(req.url(),domains) && (['GET','HEAD'].includes(req.method()) ||
        (login && !signedIn && req.method()==='POST' && siteAllowed(req.url(),site.loginDomains)))
      return allow?route.continue():route.abort()
    })
    page=await ctx.newPage()
    page.setDefaultTimeout(8000)
    if(login){
      signedIn=await site.authenticate(page,ctx)
      if(!signedIn)return {status:'로그인 미확인',rows:[]}
    }
    const result=await read(page,site,source,filter,login)
    if(login && !await site.active(ctx))return {status:'로그인 만료',rows:[]}
    return result
  }catch{
    const blocked=await page?.locator('body').innerText({timeout:800}).catch(()=>'')
    const reason=/captcha|(?:접근|접속).{0,12}제한|자동입력|비정상|access denied|security verification|로봇|보안 확인/i.test(blocked||'')
    return {status:reason?'접근 제한 · 직접 확인 필요':login&&!signedIn?'사용자 로그인 미완료':'검색창·상품 목록 확인 실패',rows:[]}
  }finally{await browser.close()}
}
