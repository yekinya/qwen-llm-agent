import {lookup} from 'node:dns/promises'
import {request} from 'node:https'
import {BlockList} from 'node:net'
import {launch} from './runtime.mjs'
import {mask, risk} from '../openclaude/src/local/privacy.mjs'
import {providers,readerError,searchTarget,searchSources} from './search.mjs'

const blocked = new BlockList()
for (const [base,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],
  ['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],
  ['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]]) {
  blocked.addSubnet(base,bits)
}
const deny = () => { throw Object.assign(readerError('denied'),{message:'허용된 HTTPS 주소와 요청 범위를 확인하세요.'}) }
const limit = 3_000_000
const clean = text => mask(text.replace(/[\p{Cc}\p{Cf}]/gu,c=>c==='\n'?c:' ').trim()).slice(0,12000)

export function checkedUrl(raw) {
  const url = new URL(raw)
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !url.hostname.includes('.') ||
      url.hostname.endsWith('.local') || url.hostname.endsWith('.localhost') || url.hostname.includes(':') ||
      blocked.check(url.hostname) || raw.length > 2048 || /[\s\\]/.test(raw)) deny()
  url.hash = ''
  return url
}

// Resolve once and connect to that address while preserving TLS hostname checks.
// No proxy, credentials, cookies or client-side page requests on public reads.
async function download(url) {
  const {address} = await lookup(url.hostname,{family:4})
  if (blocked.check(address)) deny()
  return new Promise((resolve,reject)=>{
    const req = request(url,{agent:false, family:4, lookup:(_host,_options,cb)=>cb(null,address,4),
      signal:AbortSignal.timeout(12000),headers:{'User-Agent':'QwenLocalReader/1.0',Accept:'text/html,text/plain'}},res=>{
      if ([301,302,303,307,308].includes(res.statusCode) && res.headers.location) {
        res.destroy()
        return resolve({next:new URL(res.headers.location,url).href})
      }
      const type = res.headers['content-type'] || ''
      if (res.statusCode !== 200 || !/^text\/(?:html|plain)\b/i.test(type)) {
        res.destroy()
        return reject(readerError([401,403,429].includes(res.statusCode)?'challenge':'unavailable'))
      }
      const chunks = []
      let size = 0
      res.on('error',reject)
      res.on('data',b=>{
        if ((size+=b.length)>limit) res.destroy(Error('페이지 크기 초과'))
        else chunks.push(b)
      })
      res.on('end',()=>resolve({body:Buffer.concat(chunks),type}))
    })
    req.on('error',reject)
    req.end()
  })
}

async function extract(page, url, account) {
  const body = await page.evaluate(()=>{
    const root = document.querySelector('article') || document.querySelector('main') || document.body
    const clone = root.cloneNode(true)
    clone.querySelectorAll('script,style,noscript,template,form,input,textarea,button,nav,footer,header,[hidden],[aria-hidden="true"]').forEach(n=>n.remove())
    document.body.replaceChildren(clone)
    return document.title + '\n' + clone.innerText.slice(0,20000)
  })
  let text = body
  let source = url.origin + url.pathname
  for (const secret of account ? [account.password,account.user] : []) {
    text = text.replaceAll(secret,'[private]')
    if (decodeURIComponent(source).includes(secret)) source = url.origin
  }
  const result = clean(text)
  if (!result) throw readerError('body')
  return {source:clean(source), text:result}
}

export async function publicRead(kind, input, allowed) {
  const search = kind === 'search'
  if (!['read','search'].includes(kind) || typeof input !== 'string' || !input.trim() ||
      (search && (input.length>240 || risk(input)>1)) || mask(input)!==input ||
      /\[private:|[?&](?:key|code|auth|signature|sig|session)=/i.test(input)) deny()
  const catalog=providers(allowed)
  if(search)return searchSources(input,catalog,staticSearch)
  const url=checkedUrl(input)
  if(mask(decodeURIComponent(url.href))!==decodeURIComponent(url.href))deny()
  const target=searchTarget(url,catalog)
  if(target)return searchSources(target.input,catalog,staticSearch,target.provider)
  return staticPage(url)
}

function staticSearch(provider,input){
  return staticPage(checkedUrl(provider.searchURL(input)),provider)
}

async function staticPage(url,provider) {
  let response
  for (let count=0; count<4; count++) {
    if (mask(decodeURIComponent(url.href))!==decodeURIComponent(url.href)) deny()
    response = await download(url)
    if (!response.next) break
    url = checkedUrl(response.next)
  }
  if (!response.body) deny()
  const {browser} = await launch()
  try {
    const context = await browser.newContext({javaScriptEnabled:false, serviceWorkers:'block', acceptDownloads:false,offline:true})
    const page = await context.newPage()
    let served = false
    await context.route('**/*',route=>{
      if (served || route.request().url()!==url.href) return route.abort()
      served = true
      return route.fulfill({contentType:response.type,body:response.body,headers:{'Content-Security-Policy':"default-src 'none'; form-action 'none'"}})
    })
    await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:8000})
    if (!provider) return await extract(page,url)
    return await provider.results(page,url,checkedUrl,clean)
  } finally { await browser.close() }
}

// Never accept an origin, selector, arbitrary JavaScript, or navigation from the model.
export async function readAccount(browser, account, transport=async route =>
  route.fetch({maxRedirects:0,maxRetries:0,timeout:12000})) {
  const {login,post,target,selector,user,password} = account
  const urls = [login,post,target].map(checkedUrl)
  if (urls.some(url=>url.origin!==urls[0].origin || url.search || url.hash) || !user || !password) deny()
  const context = await browser.newContext({javaScriptEnabled:false, serviceWorkers:'block',acceptDownloads:false})
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(7000)
    const steps = ['GET','POST','GET']
    let index = 0, failed = false
    await context.route('**/*',async route=>{
      const req = route.request()
      if (req.resourceType() !== 'document' || req.frame()!==page.mainFrame()) return route.abort()
      try {
        if (failed || req.method()!==steps[index] || req.url()!==urls[index]?.href) deny()
        const step = index++
        const response = await transport(route)
        const status = response.status()
        // Never allow a redirect to replay a form, even to a same-origin page.
        if (step===1 && [301,302,303].includes(status)) {
          const location = response.headers().location
          if (!location || new URL(location,post).origin!==urls[0].origin) deny()
          return route.fulfill({status:200,contentType:'text/html',body:'<html></html>'})
        }
        if (status!==200 || !/^text\/html/i.test(response.headers()['content-type'] || '')) deny()
        const body = await response.body()
        if (body.length>limit) deny()
        await route.fulfill({status:200,contentType:'text/html; charset=utf-8',body,
          headers:{'Content-Security-Policy':"default-src 'none'; form-action 'self'; base-uri 'none'"}})
      } catch { failed = true; await route.abort().catch(()=>{}) }
    })
    await page.goto(urls[0].href)
    const pass = page.locator('input[type=password]')
    const form = page.locator('form').filter({has:pass})
    const identity = form.locator('input:is([type=email],[type=text],[type=tel],:not([type])):visible')
    const submit = form.locator('button:not([type]),button[type=submit],input[type=submit]').filter({visible:true})
    const challenge = () => page.locator('input[autocomplete=one-time-code],input[name*=otp i],[id*=captcha i],[class*=captcha i]').count()
    if (await challenge() || await form.count()!==1 || await identity.count()!==1 || await submit.count()!==1 ||
        !await form.evaluate((f,action)=>f.method==='post' && f.action===action && (!f.target || f.target==='_self'),urls[1].href) ||
        await submit.evaluate(b=>b.hasAttribute('formaction') || b.hasAttribute('formmethod') || b.hasAttribute('formtarget'))) deny()
    await identity.fill(user)
    await pass.fill(password)
    await submit.click()
    if (failed || index!==2 || await challenge()) deny()
    await page.goto(urls[2].href)
    if (failed || index!==3 || await challenge() || await pass.count() || !await page.locator('css='+selector).first().isVisible()) deny()
    return await extract(page,urls[2],account)
  } finally { await context.close() }
}

export async function collect(payload) {
  if (payload.kind!=='account') return publicRead(payload.kind,payload.input,payload.allowed)
  const {browser}=await launch()
  try { return await readAccount(browser,payload.account) }
  finally { await browser.close() }
}
