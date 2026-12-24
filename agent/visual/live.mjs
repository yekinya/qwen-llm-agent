// The work browser: one browser per site, kept open between commands, so a task goes on from the page it is on
// instead of starting over. Each command acts on the current page and says where it ended up.
// The window is hidden while the owner leaves the work to it (위임) and shown when they want to watch (공동 작업).
//
// The host starts this with the site's saved state on the first line of standard input; every later line is one
// command {id, op, ...} and is answered with {id, ...}. After each command, and on a keep-alive visit while idle,
// the browser state is sent as {event:'state'} for the host to keep, unless the page is asking for a password.
import {createInterface} from 'node:readline'
import {pathToFileURL} from 'node:url'
import {visibleBrowser,windowControl} from './runtime.mjs'
import {guard,pace,siteUrl,siteKey,privateHost} from './site.mjs'
import {act,plan,compact,locate,limits,secretRef} from './flow.mjs'

export const life={idleMs:24*3600e3,keepAliveMs:20*60e3}
const targetForm=/^(?:role|text|label|placeholder|testid|title|alt|css)=\S/

// A target written as plain words ("장바구니", "검색어") is what a person would point at: a button or link with that
// name first, then a field, then any text. The one used is named in the result.
export async function pick(page,target,action){
  if(targetForm.test(target)){const l=locate(page,target);l.label=target;return l}
  const name=target.trim()
  const field=['fill','select','check','uncheck','focus'].includes(action)
  const kinds=field?[['textbox',{exact:true}],['searchbox',{exact:true}],['combobox',{exact:true}],['label'],['placeholder'],['textbox',{}],['searchbox',{}],['placeholderLoose']]
    :[['button',{exact:true}],['link',{exact:true}],['tab',{exact:true}],['menuitem',{exact:true}],['checkbox',{exact:true}],['option',{exact:true}],['text'],['button',{}],['link',{}],['textLoose']]
  for(const [kind,options] of kinds){
    const l=kind==='label'?page.getByLabel(name,{exact:true}):kind==='placeholder'?page.getByPlaceholder(name,{exact:true}):kind==='placeholderLoose'?page.getByPlaceholder(name)
      :kind==='text'?page.getByText(name,{exact:true}):kind==='textLoose'?page.getByText(name):page.getByRole(kind,{name,...options})
    const shown=l.filter({visible:true})
    const count=await shown.count().catch(()=>0)
    if(count){
      const one=shown.first()
      one.label=(['label','placeholder','placeholderLoose','text','textLoose'].includes(kind)?kind.replace('Loose','')+'="'+name+'"':kind+' "'+name+'"')+(count>1?' · 같은 대상 '+count+'개 중 첫 번째':'')
      return one
    }
  }
  const none=page.getByText(name,{exact:true}).first()
  none.label='"'+name+'" (화면에 보이는 대상 없음)'
  return none
}

// The lines of the page's structure that mention the words, each with the target that points at it.
export function found(tree,words){
  const want=words.toLowerCase().replace(/\s+/g,' ').trim()
  const lines=tree.split('\n'), hits=[]
  for(let i=0;i<lines.length&&hits.length<25;i++){
    if(!lines[i].toLowerCase().replace(/\s+/g,' ').includes(want))continue
    const m=/^\s*- ([a-z]+) "((?:[^"\\]|\\.)*)"/.exec(lines[i])
    const parent=lines.slice(0,i).reverse().find(l=>l.search(/\S/)<lines[i].search(/\S/))
    hits.push({line:lines[i].trim().slice(0,300),...(m&&!['text','paragraph','heading','cell','row','listitem','img'].includes(m[1])?{target:'role='+m[1]+' '+m[2].slice(0,80)}:{}),
      ...(parent?{in:parent.trim().slice(0,120)}:{})})
  }
  return {count:lines.filter(l=>l.toLowerCase().replace(/\s+/g,' ').includes(want)).length,hits}
}

export async function live(first,{send,input,seams={}}){
  const {idleMs,keepAliveMs}={...life,...seams.life}
  const target=siteUrl(first.url)
  const site=siteKey(target)
  const outside=!privateHost(target.hostname)
  const [width,height]=/^(\d{3,4})x(\d{3,4})$/.exec(first.size||'1280x900')?.slice(1).map(Number)||[1280,900]
  const browser=await (seams.open||visibleBrowser)({hidden:false})
  const window=seams.control||windowControl(browser)
  if(first.show!==true)window.hide()
  const context=await browser.newContext({acceptDownloads:false,viewport:{width,height},...(first.state?{storageState:first.state}:{})})
  context.setDefaultTimeout(8000)
  context.setDefaultNavigationTimeout(limits.stepMs)
  if(outside)await guard(context,target)
  let page, dialogs=[], opened=0, last=Date.now(), visited=0
  const watch=p=>p.on('dialog',d=>{
    // An alert only says something; a question (confirm, prompt) is answered "no": nothing is agreed to on the owner's behalf.
    dialogs.push({kind:d.type(),message:d.message().slice(0,300)})
    ;(d.type()==='alert'||d.type()==='beforeunload'?d.accept():d.dismiss()).catch(()=>{})
  })
  context.on('page',p=>{watch(p);page=p;opened++})
  page=await context.newPage()
  opened=0
  // Same site: the address of the site or any of its subdomains (www., buy., login.).
  const allow=next=>outside?siteKey(next)===site&&next.protocol==='https:':next.origin===target.origin
  // A page reached by a command is shown short; look shows more. On a long page the rest is reached with find.
  const structure=async(where,cap=limits.structure)=>{
    const text=compact(await (where?where.first():page.locator('body')).ariaSnapshot({timeout:4000}))
    if(text.length<=cap)return text
    return text.slice(0,cap).replace(/\n[^\n]*$/,'')+'\n… 구조가 길어 '+text.length+'자 중 앞 '+cap+'자만 보입니다 · 아래쪽 버튼이나 문구는 qwen browser find 문구 로 찾고, 더 보려면 qwen browser look'
  }
  const settle=async()=>{
    await page.waitForLoadState('domcontentloaded',{timeout:8000}).catch(()=>{})
    await page.waitForTimeout(700)
  }
  // What a person would notice after acting: where the page is, a message box, a dialog on top of the page.
  const where=async()=>{
    const open=page.locator('[role=dialog],[role=alertdialog],dialog[open]').filter({visible:true})
    let layer
    if(await open.count().catch(()=>0))layer=compact(await open.first().ariaSnapshot({timeout:3000}).catch(()=>'')).slice(0,3000)
    const view={url:page.url(),title:await page.title().catch(()=>''),shown:window.shown,
      ...(dialogs.length?{dialogs}:{}),...(opened?{opened}:{}),...(layer?{layer}:{})}
    dialogs=[];opened=0
    return view
  }
  const keep=async()=>{
    // A page asking for a password is not a state worth keeping: it would replace a good login with a logged-out one.
    if(await page.locator('input[type=password]').filter({visible:true}).count().catch(()=>0))return
    send({event:'state',url:page.url(),title:await page.title().catch(()=>''),state:await context.storageState()})
  }
  const shots=[]
  const picture=async name=>shots.push({id:name,png:(await page.screenshot({type:'png',timeout:5000})).toString('base64')})

  const handle=async m=>{
    if(m.op==='open'){
      const next=siteUrl(m.url)
      if(!allow(next))throw Error('이 작업 브라우저는 '+site+' 용입니다 · 다른 사이트는 qwen browser open 그 주소')
      if(outside)await pace()
      await page.goto(next.href,{waitUntil:'domcontentloaded'})
      await settle()
      return {...await where(),...(m.look===false?{}:{snapshot:await structure(undefined,6000)})}
    }
    if(m.op==='do'){
      const todo=plan(m.steps)
      if(todo.some(s=>typeof s.value==='string'&&secretRef.test(s.value)))throw Error('작업 브라우저에는 보관 값을 입력하지 않습니다 · 로그인은 qwen browser login 주소')
      const results=[]
      let snapshot
      const from=page.url()
      shots.length=0
      for(const [i,s] of todo.entries()){
        const at=Date.now()
        let used
        try{
          if(outside&&!['wait','shot','snapshot','expect','expectText','expectUrl','waitFor','scroll'].includes(s.action))await pace()
          const out=await act(page,s,{timeout:s.timeout??10000,picture,structure,allow,target:/^https?:/.test(page.url())?new URL(page.url()):target,
            find:async(p,t,a)=>{const l=await pick(p,t,a);used=l.label;return l}})
          if(s.action==='snapshot')snapshot=out
          if(['click','dblclick','press','goto','select','check','uncheck'].includes(s.action))await settle()
          results.push({i:i+1,step:s.action+(used?' '+used:s.path?' '+s.path:s.key?' '+s.key:''),ok:true,ms:Date.now()-at})
        }catch(e){
          results.push({i:i+1,step:s.action+(used?' '+used:s.target?' '+s.target:''),ok:false,ms:Date.now()-at,
            error:String(e.message).replace(/\x1b\[[0-9;]*m/g,'').split('\n').map(l=>l.trim()).filter(Boolean).slice(0,3).join(' · ').slice(0,400)})
          break
        }
      }
      // A command that led to another page shows that page, so the next step needs no look.
      if(!snapshot&&page.url()!==from&&results.every(r=>r.ok))snapshot=await structure(undefined,6000).catch(()=>undefined)
      return {ok:results.every(r=>r.ok),steps:results,...await where(),...(snapshot?{snapshot}:{}),shots:[...shots]}
    }
    if(m.op==='look')return {...await where(),snapshot:await structure(m.target?await pick(page,m.target,'look'):undefined)}
    if(m.op==='find'){
      if(typeof m.text!=='string'||!m.text.trim()||m.text.length>200)throw Error('찾을 문구가 필요합니다.')
      return {...await where(),find:found(compact(await page.locator('body').ariaSnapshot({timeout:6000})),m.text)}
    }
    if(m.op==='show'){window.show();return await where()}
    if(m.op==='hide'){window.hide();return await where()}
    if(m.op==='cookies'){
      // A login finished in the owner's own browser: this browser takes over its cookies and stays where it is.
      if(m.state?.cookies?.length)await context.addCookies(m.state.cookies).catch(()=>{})
      return {ok:true}
    }
    throw Error('알 수 없는 명령')
  }

  const idle=setInterval(async()=>{
    if(Date.now()-last>idleMs){input.close();return}
    // Visiting the site now and then keeps its login alive on the server while the work browser is open.
    if(Date.now()-Math.max(last,visited)>=keepAliveMs&&(outside||seams.life)){
      visited=Date.now()
      await context.request.get(target.origin+'/',{timeout:15000}).catch(()=>{})
      await keep().catch(()=>{})
    }
  },Math.min(keepAliveMs,60000))
  try{
    for await(const line of input){
      let m
      try{m=JSON.parse(line)}catch{continue}
      last=Date.now()
      if(m.op==='close'){await keep().catch(()=>{});send({id:m.id,ok:true,closed:true});break}
      try{
        const reply=await handle(m)
        if(m.id!==undefined)send({id:m.id,ok:true,...reply})
      }catch(e){
        if(m.id!==undefined)send({id:m.id,ok:false,error:String(e.message).split('\n')[0].slice(0,300),...await where().catch(()=>({}))})
      }
      if(m.op!=='cookies')await keep().catch(()=>{})
      last=Date.now()
    }
  }finally{
    clearInterval(idle)
    // The session ended (or the browser idled out): the login it held is kept for the next one.
    await keep().catch(()=>{})
    await browser.close().catch(()=>{})
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const input=createInterface({input:process.stdin,crlfDelay:Infinity})
  const send=m=>process.stdout.write(JSON.stringify(m)+'\n')
  const lines=input[Symbol.asyncIterator]()
  const head=await lines.next()
  let first
  try{first=JSON.parse(head.value)}catch{process.exit(2)}
  try{
    send({event:'ready',site:siteKey(siteUrl(first.url))})
    await live(first,{send,input:{close:()=>input.close(),[Symbol.asyncIterator]:()=>lines}})
  }catch(e){send({event:'failed',error:String(e.message).split('\n')[0].slice(0,300)})}
  process.exit(0)
}
