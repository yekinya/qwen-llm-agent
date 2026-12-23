// The owner logs in with a browser that nothing remote-controls.
//
// A check such as Cloudflare Turnstile looks at whether the browser can be
// remote controlled (navigator.webdriver) and refuses it, whoever clicks. Any
// remote-debugging flag sets that mark, a pipe as much as a port. Measured on a
// real login page: with the mark the check never produced its token; without
// it, the token appeared within two seconds and no click was needed.
//
// So for such a site the bundled Chromium is started with its own profile
// folder and no remote-debugging flag. A small extension written for this one
// launch fills in the ID and the password on the site's login page and reports
// the page address and the site's cookies to this program on a loopback port
// that needs a one-time key. The owner presses the login button. Nothing about
// the browser is disguised. Google Chrome itself is not used because it no
// longer loads an extension from the command line.
import {spawn} from 'node:child_process'
import {createServer} from 'node:http'
import {randomBytes} from 'node:crypto'
import {mkdirSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

const sleep=ms=>new Promise(r=>setTimeout(r,ms))

export async function ownBinary(){
  process.env.PLAYWRIGHT_BROWSERS_PATH??=new URL('./.cache',import.meta.url).pathname
  const {chromium}=await import('playwright-core')
  return {path:chromium.executablePath(),name:'Chromium'}
}

const ended=child=>new Promise(r=>{if(child.exitCode!==null||child.signalCode!==null)r();else child.once('exit',r)})
async function stop(child){
  if(child.exitCode!==null||child.signalCode!==null)return
  child.kill('SIGTERM')
  await Promise.race([ended(child),sleep(8000)])
  if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await ended(child)}
}

// Runs in the browser. Reads only this site's cookies and pages; fills only its login page; talks only to this program.
function extension(folder,{origin,host,port,key,start}){
  // A new folder each time: the profile keeps the worker of an extension it saw before and would start that one,
  // still calling the address and key of the last login, so nothing would report (measured: every second login failed).
  for(const old of readdirSync(folder))if(old.startsWith('qwen-login'))rmSync(join(folder,old),{recursive:true,force:true})
  const dir=join(folder,'qwen-login-'+key.slice(0,12))
  rmSync(dir,{recursive:true,force:true})
  mkdirSync(dir,{recursive:true,mode:0o700})
  const sites=[origin+'/*','*://*.'+host+'/*','*://'+host+'/*']
  writeFileSync(join(dir,'manifest.json'),JSON.stringify({manifest_version:3,name:'Qwen 로그인 도우미',version:'1',
    description:'이 사이트의 로그인 칸을 채우고 로그인 상태를 Qwen에 전달합니다.',
    permissions:['cookies','tabs'],host_permissions:[...sites,'http://127.0.0.1:'+port+'/*'],
    background:{service_worker:'bg.js'},content_scripts:[{matches:sites,js:['page.js'],run_at:'document_idle',all_frames:false}]}))
  writeFileSync(join(dir,'bg.js'),`
const base='http://127.0.0.1:${port}/${key}/', host=${JSON.stringify(host)}, pages=new Map()
let fill
chrome.runtime.onMessage.addListener((m,sender,reply)=>{
  if(!sender.tab)return
  if(m.kind==='page'){pages.set(sender.tab.id,{url:m.url,pass:m.pass,filled:m.filled,at:Date.now()});return}
  if(m.kind==='fill'){
    // The values are fetched once, for the login page this program opened, and forgotten after use.
    const take=fill?Promise.resolve(fill):fetch(base+'fill').then(r=>r.json()).catch(()=>({}))
    take.then(v=>{if(v&&v.password)fill=v;reply(m.origin===${JSON.stringify(origin)}?v:{})})
    return true
  }
})
// The browser starts on a blank page and the login page is opened from here, once this extension is running:
// a page loaded before the extension started would have no page script. A restarted worker finds the page already open.
chrome.tabs.query({}).then(tabs=>{
  if(tabs.some(t=>/^https?:/.test(t.url||'')))return
  const blank=tabs.find(t=>!t.url||t.url==='about:blank'||t.url.startsWith('chrome://newtab'))
  return blank?chrome.tabs.update(blank.id,{url:${JSON.stringify(start)}}):chrome.tabs.create({url:${JSON.stringify(start)}})
}).catch(()=>{})
setInterval(async()=>{
  // A tab that stopped reporting was closed or left the site.
  for(const [id,p] of pages)if(Date.now()-p.at>3500)pages.delete(id)
  const cookies=await chrome.cookies.getAll({}).then(all=>all.filter(c=>{const d=c.domain.replace(/^\\./,'');return d===host||d.endsWith('.'+host)||host.endsWith('.'+d)})).catch(()=>[])
  // Open web tabs of any site: a login through another site (Naver, Kakao) leaves this one for a while without being over.
  const tabs=await chrome.tabs.query({}).then(all=>all.filter(t=>/^https?:/.test(t.url||t.pendingUrl||'')).length).catch(()=>-1)
  fetch(base+'state',{method:'POST',body:JSON.stringify({pages:[...pages.values()],cookies,tabs})}).catch(()=>{})
},1000)
`)
  writeFileSync(join(dir,'page.js'),`
const visible=e=>e&&!e.disabled&&e.type!=='hidden'&&e.offsetParent!==null
const password=()=>[...document.querySelectorAll('input[type=password]')].find(visible)
const userField=()=>{
  const p=password(), form=p?.form||document
  const all=[...form.querySelectorAll('input')].filter(e=>visible(e)&&!['password','checkbox','radio','submit','button','hidden','image','file'].includes(e.type))
  return all.find(e=>/user|login|email|account|^id$|아이디/i.test(e.name+' '+e.id+' '+e.autocomplete+' '+(e.placeholder||'')))||all[0]
}
const put=(field,value)=>{
  if(!field||!value||field.value)return
  const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set
  set.call(field,value)
  field.dispatchEvent(new Event('input',{bubbles:true}));field.dispatchEvent(new Event('change',{bubbles:true}))
}
let filled=false, values=null, asked=false, tries=0
// A sign-in that asks for the ID first and the password on the next step (Google and others): fill each as it appears.
const idField=()=>[...document.querySelectorAll('input[type=email],input[autocomplete~=username],input[name=identifier]')].find(visible)
const report=()=>chrome.runtime.sendMessage({kind:'page',url:location.href,pass:Boolean(password()),filled}).catch(()=>{})
const fill=()=>{
  if(!values){
    if(asked||tries>=10||!(password()||idField()))return
    asked=true;tries++
    // The extension may still be starting: ask again on a later tick when nothing came back.
    chrome.runtime.sendMessage({kind:'fill',origin:location.origin}).then(v=>{asked=false;if(v&&v.password){values=v;fill()}}).catch(()=>{asked=false})
    return
  }
  if(!values.password)return
  const p=password()
  put(p?userField():idField(),values.user)
  if(p){put(p,values.password);filled=true}
}
const tick=()=>{fill();report()}
tick();setInterval(tick,1000)
`)
  return dir
}

const sameSite={strict:'Strict',lax:'Lax',no_restriction:'None'}

/**
 * Opens the login page in the owner's browser, fills the ID and the password, and waits for the owner
 * to log in. The result carries the logged-in state for later flows.
 */
export async function ownLogin({target,site,credentials,profile,windowMs=180000,self=false},{say=()=>{},code=()=>undefined,binary,extra=[]}={}){
  const started=Date.now()
  const app=binary||await ownBinary()
  const folder=profile||join(tmpdir(),'qwen-own-'+process.pid)
  mkdirSync(folder,{recursive:true,mode:0o700})
  const runtime={engine:app.name+' · 원격 제어 없음',headless:false}
  // The site's key decides which cookies belong to it (google.com covers mail., drive., calendar. …).
  const host=site&&!site.includes(':')?site:target.hostname.replace(/^www\./,'')
  const key=randomBytes(24).toString('hex')
  let fill=credentials?{user:credentials.user,password:credentials.password}:{}
  let last={pages:[],cookies:[]}, reported=0, filled=false
  const server=createServer((req,res)=>{
    const path=req.url||''
    if(req.method==='GET'&&path==='/'+key+'/fill'){
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'})
      // The extension asks once, from the site's login page; the values go to that page only.
      if(fill.password)filled=true
      res.end(JSON.stringify(fill));fill={}
      return
    }
    if(req.method==='POST'&&path==='/'+key+'/state'){
      let body=''
      req.on('data',c=>{body+=c;if(body.length>1e6)req.destroy()})
      req.on('end',()=>{try{const data=JSON.parse(body);if(Array.isArray(data.pages)&&Array.isArray(data.cookies)){last=data;reported=Date.now();if(process.env.QWEN4_OWN_TRACE)process.stderr.write('own '+JSON.stringify({p:data.pages.map(p=>[p.url.slice(-30),p.pass,p.filled]),c:data.cookies.length,f:filled})+'\n')}}catch{};res.end()})
      return
    }
    res.writeHead(404);res.end()
  })
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const done=extra=>({ok:false,site,ms:Date.now()-started,window:true,own:true,runtime,...extra})
  let child
  const state=unverified=>{
    const page=last.pages.find(p=>!p.pass)||last.pages[0]
    return {ok:true,filled,...(unverified?{unverified:true}:{}),url:page?.url||target.href,
      state:{cookies:last.cookies.map(c=>({name:c.name,value:c.value,domain:c.domain,path:c.path,expires:c.session?-1:c.expirationDate,
        httpOnly:c.httpOnly,secure:c.secure,sameSite:sameSite[c.sameSite]||'Lax'})),origins:[]}}
  }
  try{
    const dir=extension(folder,{origin:target.origin,host,port:server.address().port,key,start:target.href})
    child=spawn(app.path,['--user-data-dir='+folder,'--no-first-run','--no-default-browser-check','--disable-search-engine-choice-screen',
      '--load-extension='+dir,'--disable-extensions-except='+dir,...extra,'about:blank'],{stdio:'ignore'})
    let failed
    child.on('error',e=>{failed=e})
    // The first start of the browser on this Mac, or of a new profile, can take a while.
    for(const end=Date.now()+45000;!reported&&Date.now()<end&&!failed&&child.exitCode===null;await sleep(300));
    if(!reported)return done({reason:'error',error:app.name+' 을(를) 시작하지 못했습니다'})
    say({event:'own',browser:app.name,seconds:Math.round(windowMs/1000),...(self?{self:true}:{})})
    const here=url=>{try{const u=new URL(url);return u.origin+u.pathname.replace(/\/$/,'')}catch{return ''}}
    const login=here(target.href)
    // Steps of a sign-in that show no password field: the ID page, a second factor, a check.
    // Finding an ID, resetting a password, joining: still on the way to logging in, not past it.
    const signing=url=>{try{return /sign-?in|log-?in|sign-?up|join|regist|challenge|ServiceLogin|\/auth(?:\/|$)|2fa|mfa|otp|verif|certif|find|forgot|reset|recover|passw|identif/i.test(new URL(url).pathname)}catch{return false}}
    // The owner's own login is finished by the site, not by an address: it sets a session cookie scripts cannot touch.
    // What the cookies were when the login page first showed is the measure; nothing new means not logged in yet.
    let before=null
    const session=()=>new Map(last.cookies.filter(c=>c.httpOnly).map(c=>[c.domain+' '+c.name,c.value]))
    const changed=()=>{const now=session();return [...now].some(([k,v])=>before.get(k)!==v)}
    const deadline=Date.now()+windowMs
    // A login page has to have been on screen before leaving it means anything: a window that opens on a home page
    // the owner has not logged in from yet is not a login.
    let seen=false, away=0, met=false
    for(;;){
      await sleep(500)
      const answer=code()
      if(answer===null)return done({reason:'window-closed'})
      // The browser was quit or stopped reporting: whatever the site left behind decides.
      if(child.exitCode!==null||child.signalCode!==null||Date.now()-reported>5000)
        return done(seen&&last.cookies.length&&!last.pages.some(p=>p.pass)?state(true):{reason:'window-closed'})
      if(Date.now()>deadline)return done({reason:'window-timeout'})
      const pages=last.pages
      filled||=pages.some(p=>p.filled)
      if(!pages.length){
        // Every web tab was closed: that is how the owner says they are done. A tab on another site is a login still going on.
        if(seen&&!(last.tabs>0))return done(last.cookies.length?state(true):{reason:'window-closed'})
        continue
      }
      seen=true
      // Logged in: the site's pages no longer ask for a password, and that holds for a few seconds.
      met||=pages.some(p=>p.pass||signing(p.url))
      if(met&&!before)before=session()
      const asking=pages.some(p=>p.pass||signing(p.url))||pages.every(p=>here(p.url)===login)||!met||self&&!changed()
      if(asking&&answer!=='done'){away=0;continue}
      away||=Date.now()
      if(answer==='done'||Date.now()-away>=2500){
        if(!last.cookies.length)return done({reason:'not-logged-in'})
        return done(state(asking))
      }
    }
  }catch(e){
    return done({reason:'error',error:String(e.message).split('\n')[0].slice(0,200)})
  }finally{
    fill={}
    server.close();server.closeAllConnections?.()
    if(child)await stop(child)
    for(const old of readdirSync(folder))if(old.startsWith('qwen-login'))rmSync(join(folder,old),{recursive:true,force:true})
  }
}
