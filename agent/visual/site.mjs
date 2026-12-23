// Log in to a site the way its owner would: open the login page, type the ID
// and the password, submit, and wait for a second factor when the site asks.
// Runs on the host only. The request and the one-time code arrive on standard
// input, one JSON object per line. Progress and the result leave on standard
// output the same way. Credentials never appear in either.
import {launch,visibleBrowser} from './runtime.mjs'
import {createInterface} from 'node:readline'
import {ownLogin} from './own.mjs'
import {pathToFileURL} from 'node:url'

const sleep=ms=>new Promise(r=>setTimeout(r,ms))
// A person does not act within a second of the last action. Neither does this.
export const pace=()=>sleep(1100+Math.random()*500)
export const loopback=host=>['127.0.0.1','localhost','[::1]'].includes(host)
export const privateHost=host=>loopback(host)||/^(?:10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.)/.test(host)||
  /\.(?:local|localhost|internal|lan)$/i.test(host)
export const waits={field:6000,password:10000,rejected:8000,second:60000,total:140000,window:180000}

/** https anywhere, or http on this machine for a local app. */
export function siteUrl(raw){
  const url=new URL(raw)
  const local=loopback(url.hostname)
  if(url.username||url.password||raw.length>2048||!(url.protocol==='https:'||url.protocol==='http:'&&local)||
     local&&(!(+url.port>=1024)))
    throw Error('https 주소 또는 이 컴퓨터의 로컬 개발 서버 주소가 필요합니다.')
  return url
}
/** One login per site. Local apps differ by port. */
// One Google login covers Gmail, Drive, Calendar and the rest: they share the google.com session.
// One login covers a site's subdomains (www., login., buy., mail.): the key is the domain the site registered.
const secondLevel=new Set(['co.kr','or.kr','go.kr','ne.kr','re.kr','ac.kr','pe.kr','co.jp','ne.jp','or.jp','ac.jp','co.uk','org.uk','ac.uk','com.au','net.au','org.au','com.cn','net.cn','com.tw','com.hk','co.nz','com.br','co.in','com.sg'])
const sharedHosts=['github.io','vercel.app','netlify.app','pages.dev','herokuapp.com','web.app','firebaseapp.com','blogspot.com','azurewebsites.net','cloudfront.net','workers.dev','glitch.me','onrender.com','fly.dev','appspot.com']
export function registrable(host){
  host=host.toLowerCase().replace(/\.$/,'')
  if(!host||/^[\d.]+$|^\[?[0-9a-f:]+\]?$/.test(host))return host
  const labels=host.split('.')
  const shared=sharedHosts.find(s=>host.endsWith('.'+s))
  if(shared)return labels.slice(-(shared.split('.').length+1)).join('.')
  return labels.slice(secondLevel.has(labels.slice(-2).join('.'))?-3:-2).join('.')
}
export const siteKey=url=>loopback(url.hostname)?url.host:registrable(url.hostname)

/** Requests a page may make. A public page never reaches this machine or the local network. */
export async function guard(context,target){
  const outside=!privateHost(target.hostname)
  await context.route('**/*',route=>{
    let u
    try{u=new URL(route.request().url())}catch{return route.abort()}
    if(u.protocol==='data:'||u.protocol==='blob:')return route.continue()
    if(!['http:','https:'].includes(u.protocol))return route.abort()
    if(outside&&privateHost(u.hostname))return route.abort()
    return route.continue()
  })
  await context.routeWebSocket(/.*/,ws=>{
    try{const u=new URL(ws.url());outside&&privateHost(u.hostname)?ws.close():ws.connectToServer()}catch{ws.close()}
  })
}

const visible=':not([type=hidden]):not([disabled])'
const passField='input[type=password]'+visible
const userFields=['input[autocomplete=username]','input[type=email]','input[name*=user i]','input[name*=login i]','input[name*=email i]',
  'input[id*=user i]','input[id*=login i]','input[id*=email i]','input[name=id i]','input[id=id i]','input[name*=account i]',
  'form:has(input[type=password]) input:not([type=password]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button])']
  .map(s=>s+visible)
const otpFields=['input[autocomplete=one-time-code]','input[name*=otp i]','input[id*=otp i]','input[name*=code i]','input[id*=code i]',
  'input[name*=token i]','input[name*=verif i]','input[id*=verif i]','input[name*=totp i]','input[name*=mfa i]'].map(s=>s+visible+':not([type=password])')
const second=/2단계|2차|추가\s*인증|본인\s*(?:인증|확인)|인증\s*(?:번호|코드)|보안\s*코드|verification|verify|two[- ]?factor|2fa|authenticator|one[- ]time|security code|approv|승인/i
const authPath=/log-?in|sign-?in|sso|auth|challenge|mfa|verify|otp|2fa|two|sign\b/i

// A check that a person is present. It is never answered here: the owner answers it in a window.
const humanCheck='iframe[src*=recaptcha i],iframe[src*=hcaptcha i],iframe[src*="challenges.cloudflare.com" i],.g-recaptcha,.h-captcha,'+
  '[class*=turnstile i],[id*=turnstile i],[class*=captcha i],[id*=captcha i],img[src*=captcha i],input[name*=captcha i]'
// A check that looks at the browser itself and refuses one under automation, whoever clicks. For these the owner uses their own browser.
const strictCheck='iframe[src*="challenges.cloudflare.com" i],.cf-turnstile,[class*=turnstile i],[id*=turnstile i],input[name="cf-turnstile-response"]'
const refusal=[401,403,429,503]
const refusedTitle=/just a moment|attention required|access denied|forbidden|잠시만 기다리/i

async function first(page,selectors){
  for(const selector of selectors){
    const found=page.locator(selector).first()
    if(await found.isVisible().catch(()=>false))return found
  }
}
async function type(field,value){
  await field.click({timeout:5000})
  await field.fill('')
  await field.pressSequentially(value,{delay:60+Math.random()*50})
}

/**
 * The owner logs in themselves, in a window they can see. Used when the site turns a windowless browser
 * away or asks for a human check. The ID and the password are filled in beforehand; the owner passes the
 * check and presses the login button. Nothing is submitted for them and nothing about the browser is disguised.
 */
async function byOwner({target,credentials,state:saved,windowMs,why},{say,code,open=visibleBrowser,watch}){
  const started=Date.now()
  const browser=await open()
  const runtime={engine:'Chromium 창',version:browser.version(),headless:false}
  const secrets=credentials?[credentials.password,credentials.user].filter(v=>typeof v==='string'&&v.length>=3):[]
  const redact=text=>secrets.reduce((t,v)=>t.split(v).join('[보관 값]'),String(text))
  let page, notice=''
  try{
    const context=await browser.newContext({acceptDownloads:false,viewport:null,...(saved?{storageState:saved}:{})})
    context.setDefaultTimeout(4000)
    await guard(context,target)
    // A site's alert stays up long enough to be read, then closes so the page can go on.
    context.on('dialog',dialog=>{notice=redact(dialog.message()).slice(0,200);setTimeout(()=>dialog.accept().catch(()=>{}),2500)})
    const loads=new WeakMap()
    const follow=p=>{loads.set(p,0);p.on('framenavigated',f=>{if(f===p.mainFrame())loads.set(p,(loads.get(p)||0)+1)})}
    // Whether the account the owner sent is the one that was filled in: read from what the form posted to
    // this site, since the owner may change a field and submit between two looks at the page.
    let posted
    const forms=value=>[value,new URLSearchParams({v:value}).toString().slice(2),encodeURIComponent(value),JSON.stringify(value).slice(1,-1)]
    if(credentials)context.on('request',request=>{
      if(request.method()!=='POST'||new URL(request.url()).hostname!==target.hostname)return
      const body=request.postData()||''
      if(forms(credentials.password).some(v=>body.includes(v)))posted=true
      else if(forms(credentials.user).some(v=>body.includes(v)))posted=false
    })
    context.on('page',follow)
    page=await context.newPage()
    const done=async extra=>({ok:false,site:siteKey(target),ms:Date.now()-started,window:true,runtime,...(notice?{notice}:{}),
      url:page&&!page.isClosed()?redact(page.url()):'',...extra,
      ...(extra.ok?{state:await context.storageState(),title:redact(await page.title().catch(()=>'')),
        snapshot:redact(await page.locator('body').ariaSnapshot({timeout:4000}).catch(()=>'')).slice(0,3000)}:{})})
    await page.goto(target.href,{waitUntil:'domcontentloaded',timeout:30000}).catch(()=>{})
    await page.bringToFront().catch(()=>{})
    say({event:'window',why,seconds:Math.round(windowMs/1000)})
    watch?.(page)
    const deadline=Date.now()+windowMs
    let seen=false, same=false, gone=0, filled
    for(;;){
      await sleep(700)
      const live=context.pages().filter(p=>!p.isClosed())
      if(code()===null||!live.length||!browser.isConnected())return await done({reason:'window-closed'})
      if(Date.now()>deadline)return await done({reason:'window-timeout'})
      page=live.at(-1)
      const pass=page.locator(passField).first()
      if(await pass.isVisible().catch(()=>false)){
        if(!seen&&await page.locator(strictCheck).count().catch(()=>0)>0)return await done({reason:'captcha',handoff:'own'})
        seen=true;gone=0
        if(!credentials)continue
        const user=await first(page,userFields)
        // Filled once for each page load, and only into empty fields: the owner may type something else.
        const load=page.url()+'#'+(loads.get(page)||0)
        if(filled!==load&&await pass.inputValue().catch(()=>'x')===''){
          if(user&&await user.inputValue().catch(()=>'x')==='')await user.fill(credentials.user).catch(()=>{})
          await pass.fill(credentials.password).catch(()=>{})
        }
        filled=load
        same=await pass.inputValue().catch(()=>'')===credentials.password&&(!user||await user.inputValue().catch(()=>'')===credentials.user)
        continue
      }
      const state=await page.evaluate(()=>document.readyState).catch(()=>'')
      const waiting=refusedTitle.test(await page.title().catch(()=>''))||Boolean(await first(page,otpFields))
      if(!seen){
        // A state from an earlier login may still hold: no form to fill means the owner is already in.
        if(saved&&state==='complete'&&!waiting&&Date.now()-started>5000)return await done({ok:true,already:true})
        continue
      }
      // Still on the login address, or on a page of refusal: a reload after a failed check, not a login.
      const at=(()=>{try{const u=new URL(page.url());return u.origin+u.pathname.replace(/\/$/,'')}catch{return ''}})()
      if(state!=='complete'||waiting||at===target.origin+target.pathname.replace(/\/$/,'')||await page.locator(strictCheck+','+humanCheck).count().catch(()=>0)>0){gone=0;continue}
      gone||=Date.now()
      // The form is gone and stays gone: the site let the owner in.
      if(Date.now()-gone>=2500)return await done({ok:true,typed:posted??same})
    }
  }catch(e){
    return {ok:false,site:siteKey(target),ms:Date.now()-started,window:true,reason:'error',runtime,
      error:redact(String(e.message).replace(/\x1b\[[0-9;]*m/g,'').split('\n')[0].slice(0,240))}
  }finally{await browser.close().catch(()=>{})}
}

/** Logs in without a window when the site allows it, and hands over to the owner's window when it does not. */
export async function login(request,hooks={}){
  const {say=()=>{},code=()=>undefined}=hooks
  const target=siteUrl(request.url)
  const own=()=>!request.credentials&&!request.state?{ok:false,site:siteKey(target),ms:0,need:'login',window:true}:ownLogin({target,site:siteKey(target),credentials:request.credentials,profile:request.profile,windowMs:request.windowMs||waits.window},{say,code,...hooks.own})
  // The owner logs in themselves: a window with nothing filled in, and the login is theirs to finish.
  if(request.self===true)return ownLogin({target,site:siteKey(target),profile:request.profile,windowMs:request.windowMs||300000,self:true},{say,code,...hooks.own})
  // Google refuses sign-in from a browser under automation, so its login always happens in the owner's browser.
  if(request.window==='own'||/(?:^|\.)google\.com$/.test(target.hostname))return own()
  let why=request.window===true?'known':undefined
  if(!why){
    const result=await unattended(request,{say,code})
    if(!result.handoff)return result
    why=result.handoff
    delete result.handoff
    if(request.window===false)return result
    // The owner is asked for the account first, so the window opens with it filled in.
    if(!request.credentials&&!request.state)return {...result,ok:false,need:'login',window:true,reason:undefined}
    if(why==='own')return own()
  }
  if(!request.credentials&&!request.state)return {ok:false,site:siteKey(target),ms:0,need:'login',window:true}
  const result=await byOwner({target,credentials:request.credentials,state:request.state,windowMs:request.windowMs||waits.window,why},{...hooks,say,code})
  // The window under automation met a check that refuses automation: the owner's own browser takes over.
  return result.handoff==='own'?own():result
}

async function unattended({url,credentials,state,success,secondMs=waits.second},{say=()=>{},code=()=>undefined}={}){
  const target=siteUrl(url)
  const {browser,runtime}=await launch()
  const started=Date.now()
  let page
  const secrets=credentials?[credentials.password,credentials.user].filter(v=>typeof v==='string'&&v.length>=3):[]
  const redact=text=>secrets.reduce((t,v)=>t.split(v).join('[보관 값]'),String(text))
  try{
    const context=await browser.newContext({acceptDownloads:false,viewport:{width:1280,height:800},...(state?{storageState:state}:{})})
    context.setDefaultTimeout(6000)
    await guard(context,target)
    page=await context.newPage()
    const structure=async()=>redact(await page.locator('body').ariaSnapshot({timeout:4000}).catch(()=>'')).slice(0,3000)
    const done=async extra=>({ok:false,site:siteKey(target),ms:Date.now()-started,url:redact(page.url()),
      title:redact(await page.title().catch(()=>'')),runtime,...extra,
      ...(extra.ok?{state:await context.storageState()}:{}),...(extra.ok&&!extra.snapshot?{snapshot:await structure()}:{})})
    const answer=await page.goto(target.href,{waitUntil:'domcontentloaded',timeout:20000})
    const pass=page.locator(passField).first()
    // Give a client-rendered form a moment to appear.
    let user
    for(const end=Date.now()+waits.field;Date.now()<end;await sleep(300)){
      user=await first(page,userFields)
      if(user||await pass.isVisible().catch(()=>false))break
    }
    await pace()
    const hasPass=await pass.isVisible().catch(()=>false)
    // Turned away, or asked to prove a person is present: this goes to the owner, in a window.
    const status=answer?.status()??0
    if(!user&&!hasPass&&(refusal.includes(status)||refusedTitle.test(await page.title().catch(()=>''))))
      return await done({reason:'blocked',status,handoff:'refused'})
    if((user||hasPass)&&await page.locator(strictCheck).count().catch(()=>0)>0)return await done({reason:'captcha',handoff:'own'})
    if((user||hasPass)&&await page.locator(humanCheck).filter({visible:true}).count().catch(()=>0)>0)
      return await done({reason:'captcha',handoff:'human'})
    if(!user&&!hasPass)
      return await done(state?{ok:true,already:true}:{reason:'noform',snapshot:await structure()})
    if(!credentials)return await done({need:'login'})
    if(user){await type(user,credentials.user);await pace()}
    if(!await pass.isVisible().catch(()=>false)){
      // The ID goes first and the password field follows on the next screen.
      if(!user)return await done({reason:'noform',snapshot:await structure()})
      await user.press('Enter')
      await pass.waitFor({state:'visible',timeout:waits.password}).catch(()=>{})
      await pace()
      if(!await pass.isVisible().catch(()=>false))return await done({reason:'nopassword',snapshot:await structure()})
    }
    await type(pass,credentials.password)
    await pace()
    await pass.press('Enter')
    const submitted=Date.now()
    let asked, deadline, sent
    for(;;){
      await sleep(1000)
      if(Date.now()-started>waits.total)return await done({reason:'timeout',snapshot:await structure()})
      const passShown=await pass.isVisible().catch(()=>false)
      // A code field beside the password field is part of the login form, not a second step.
      const otp=passShown?undefined:await first(page,otpFields)
      if(otp){
        if(!asked){asked='otp';deadline=Date.now()+secondMs;say({event:'otp'})}
        const value=code()
        if(value===null)return await done({reason:'second-timeout',second:'otp'})
        if(value&&!sent){
          await type(otp,value);await pace();await otp.press('Enter')
          sent=Date.now();deadline=Date.now()+15000
          continue
        }
        if(sent&&Date.now()-sent>waits.rejected)return await done({reason:'second-rejected',second:'otp'})
        if(Date.now()>deadline)return await done({reason:'second-timeout',second:'otp'})
        continue
      }
      if(passShown){
        if(Date.now()-submitted>waits.rejected&&!asked)return await done({reason:'rejected',snapshot:await structure()})
        if(asked&&Date.now()>deadline)return await done({reason:'second-timeout',second:asked})
        continue
      }
      const text=(await page.locator('body').innerText({timeout:3000}).catch(()=>'')).slice(0,4000)
      const reached=success?await page.getByText(success).first().isVisible().catch(()=>false)||page.url().includes(success)
        :!(second.test(text)&&authPath.test(new URL(page.url()).pathname))
      if(reached){
        // A redirect chain may still be running. The login holds if it still looks the same a moment later.
        await sleep(1500)
        if(await pass.isVisible().catch(()=>false)||await first(page,otpFields))continue
        return await done({ok:true,second:asked})
      }
      // No field to fill: the site waits for an approval on another device.
      if(!asked){asked='approval';deadline=Date.now()+secondMs;say({event:'approval'})}
      if(code()===null||Date.now()>deadline)return await done({reason:'second-timeout',second:asked})
    }
  }catch(e){
    return {ok:false,site:siteKey(target),ms:Date.now()-started,reason:'error',runtime,
      error:redact(String(e.message).replace(/\x1b\[[0-9;]*m/g,'').split('\n')[0].slice(0,240))}
  }finally{await browser.close()}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const say=object=>process.stdout.write(JSON.stringify(object)+'\n')
  const lines=createInterface({input:process.stdin})
  let request, value
  lines.on('line',line=>{
    let data
    try{data=JSON.parse(line)}catch{return}
    if(!request){
      request=data
      // code() → undefined while waiting, a string once the owner answered, null when they gave up.
      login(request,{say,code:()=>value}).then(result=>say({done:result}),error=>say({done:{ok:false,reason:'error',error:String(error.message).slice(0,200)}}))
        .finally(()=>process.exit(0))
    }else if('otp' in data)value=typeof data.otp==='string'&&/^[\w -]{4,12}$/.test(data.otp)?data.otp.replace(/[ -]/g,''):null
  })
  lines.on('close',()=>{if(!request)process.exit(2);else if(value===undefined)value=null})
}
