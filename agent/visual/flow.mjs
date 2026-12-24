// A user flow on a local app: log in, click through menus, check what appears.
// One browser context lives for the whole flow, so cookies and page state carry
// from step to step the way they do for a person. Runs on the host only.
import {launch} from './runtime.mjs'
import {guard,pace,siteUrl} from './site.mjs'
import {visibleBrowser} from './runtime.mjs'
import {pathToFileURL} from 'node:url'

const loopback=host=>['127.0.0.1','localhost','[::1]'].includes(host)
export const limits={steps:60,shots:6,stepMs:15000,totalMs:110000,text:4000,structure:14000}
const targeted=['click','dblclick','hover','check','uncheck','focus','fill','select','expect','waitFor']
const actions=[...targeted,'goto','press','expectText','expectUrl','wait','shot','snapshot','scroll']
const targetForm=/^(?:role|text|label|placeholder|testid|title|alt|css)=\S/
// A stored login of this project, or a value the owner gave in the conversation and the vault sealed.
export const secretRef=/^(?:secret:([A-Za-z][A-Za-z0-9_-]{0,39})\.(user|password)|\[private:(?:user|password|email|phone):p[0-9a-f]{16}\])$/

// Validate before a browser starts, so a malformed file costs nothing.
// Models often write {"action":"goto","url":"/x"} or {"action":"click","role":"button","name":"저장"}.
// The meaning is plain, so it is read as the short form instead of being sent back.
function usual(step){
  const action=typeof step.action==='string'?step.action:typeof step.type==='string'&&actions.includes(step.type)?step.type:undefined
  // {"snapshot":"css=table"} looks at one part of the page; any other value ({"snapshot":"/x"}) means the whole page.
  if(step.snapshot!==undefined&&step.snapshot!==true&&Object.keys(step).length===1)return {snapshot:typeof step.snapshot==='string'&&targetForm.test(step.snapshot)?step.snapshot:true}
  if(!action||!actions.includes(action)||action in step)return step
  const {action:_a,type:_t,url,path,target,selector,locator,role,name,label,key,ms,duration,...rest}=step
  const where=target??selector??locator??(role?'role='+role+(name?' '+name:''):label?'label='+label:undefined)
  const value=action==='goto'?url??path??target:action==='press'?key??rest.value:action==='wait'?ms??duration??rest.value
    :action==='snapshot'?true:action==='shot'?name??rest.value:['expectText','expectUrl'].includes(action)?rest.text??rest.value??url:where
  if(value===undefined)return step
  if(['press','wait','shot','expectText','expectUrl'].includes(action)){delete rest.value;if(action!=='expect')delete rest.text}
  return {[action]:value,...rest}
}
export function plan(steps){
  if(!Array.isArray(steps)||!steps.length)throw Error('단계 배열이 필요합니다 · 예: [{"goto":"/login"},{"fill":"label=아이디","value":"kim"}]')
  if(steps.length>limits.steps)throw Error('단계는 '+limits.steps+'개까지입니다. 흐름을 나누세요.')
  let shots=0
  // {"goto":"/x","wait":1500} means go there, then wait: two steps written as one.
  steps=steps.flatMap(step=>{
    if(!step||typeof step!=='object'||Array.isArray(step)||!('wait' in step))return [step]
    const others=actions.filter(name=>name!=='wait'&&name in step)
    if(others.length!==1)return [step]
    const {wait,...first}=step
    return [first,{wait}]
  })
  if(steps.length>limits.steps)throw Error('단계는 '+limits.steps+'개까지입니다. 흐름을 나누세요.')
  return steps.map((step,i)=>{
    const at=(i+1)+'번째 단계 · '
    if(!step||typeof step!=='object'||Array.isArray(step))throw Error(at+'객체가 아닙니다.')
    step=usual(step)
    const names=actions.filter(name=>name in step)
    if(names.length!==1)throw Error(at+'동작은 하나만 지정합니다 · 예 {"goto":"/orders"} {"click":"role=button 저장"} {"fill":"label=이름","value":"kim"} {"snapshot":true} · '+actions.join(' | '))
    const action=names[0], value=step[action]
    const extra=Object.keys(step).filter(k=>![action,'value','text','hidden','count','in','timeout'].includes(k))
    if(extra.length)throw Error(at+'알 수 없는 항목 · '+extra.join(', '))
    const string=(v,name)=>{if(typeof v!=='string'||!v||v.length>limits.text)throw Error(at+name+' 문자열이 필요합니다.');return v}
    const out={action}
    if(targeted.includes(action))out.target=string(value,action)
    if(action==='goto')out.path=string(value,'goto')
    if(action==='press'){out.key=string(value,'press');if(step.in!==undefined)out.target=string(step.in,'in')}
    if(['fill','select'].includes(action)){
      if(typeof step.value!=='string'||step.value.length>limits.text)throw Error(at+'value 문자열이 필요합니다.')
      // A mask is what the privacy filter shows in place of a value. Typed into a form it is garbage.
      if(/\[private:[a-z]+:(?:masked|unsaved)\]|^secret:(?!.*\.(?:user|password)$)/.test(step.value.trim())||/^secret:.*\s$/.test(step.value))
        throw Error(at+'value가 가려진 값이거나 형식이 다릅니다 · 보관한 로그인은 "secret:별칭.user" 와 "secret:별칭.password", 대화에서 받은 값은 [private:종류:p…] 참조를 그대로 씁니다.')
      out.value=step.value
    }
    if(action==='expect'){
      if(step.text!==undefined)out.text=string(step.text,'text')
      if(step.value!==undefined)out.value=string(step.value,'value')
      if(step.hidden!==undefined)out.hidden=step.hidden===true
      if(step.count!==undefined){
        if(!Number.isInteger(step.count)||step.count<0||step.count>999)throw Error(at+'count는 0~999의 정수입니다.')
        out.count=step.count
      }
    }
    if(action==='expectText'||action==='expectUrl')out.text=string(value,action)
    if(action==='wait'){
      if(!Number.isInteger(value)||value<0||value>5000)throw Error(at+'wait는 0~5000ms입니다.')
      out.ms=value
    }
    if(action==='shot'){
      if(typeof value!=='string'||!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(value)||value==='failure')throw Error(at+'shot 이름은 영문 소문자, 숫자, -, _ 32자 이내입니다.')
      if(++shots>limits.shots)throw Error('shot은 '+limits.shots+'장까지입니다.')
      out.name=value
    }
    if(action==='snapshot'){
      if(typeof value==='string'&&targetForm.test(value))out.target=value
      else if(value!==true)throw Error(at+'snapshot은 true(페이지 전체) 또는 대상(예 "css=table", "role=main")입니다.')
    }
    if(action==='scroll'){
      // Down by pixels, to the top or bottom, or to a part of the page.
      if(Number.isInteger(value)&&Math.abs(value)<=20000)out.by=value
      else if(value==='top'||value==='bottom')out.to=value
      else if(typeof value==='string'&&targetForm.test(value))out.target=value
      else throw Error(at+'scroll은 픽셀 수(예 800), "top", "bottom" 또는 대상(예 "text=다음 페이지")입니다.')
    }
    if(step.timeout!==undefined){
      if(!Number.isInteger(step.timeout)||step.timeout<100||step.timeout>limits.stepMs)throw Error(at+'timeout은 100~'+limits.stepMs+'ms입니다.')
      out.timeout=step.timeout
    }
    return out
  })
}

// Targets name what a person sees: a role and its label, a field label, a text.
export function locate(page,target){
  const match=/^(role|text|label|placeholder|testid|title|alt|css)=([\s\S]+)$/.exec(target)
  if(!match)return page.locator(target)
  const [,kind,rest]=match
  if(kind==='role'){
    if(rest.includes('['))return page.locator('role='+rest)
    const [,role,name]=/^(\S+)(?:\s+([\s\S]+))?$/.exec(rest.trim())||[]
    return page.getByRole(role,name?{name}:{})
  }
  return {text:()=>page.getByText(rest),label:()=>page.getByLabel(rest),placeholder:()=>page.getByPlaceholder(rest),
    testid:()=>page.getByTestId(rest),title:()=>page.getByTitle(rest),alt:()=>page.getByAltText(rest),css:()=>page.locator(rest)}[kind]()
}
const describe=s=>[s.action,s.target??s.path??s.key??s.text??s.name??s.to??s.by??(s.ms!==undefined?s.ms+'ms':''),
  s.action==='fill'||s.action==='select'?'← '+(secretRef.test(s.value)?s.value:JSON.stringify(s.value.slice(0,40))):'',
  s.action==='expect'?[s.text&&'text '+JSON.stringify(s.text.slice(0,40)),s.value&&'value',s.hidden&&'hidden',s.count!==undefined&&'count '+s.count].filter(Boolean).join(' '):'']
  .filter(Boolean).join(' ')

async function until(check,timeout,message){
  const end=Date.now()+timeout
  for(;;){
    if(await check().catch(()=>false))return
    if(Date.now()>end)throw Error(message)
    await new Promise(r=>setTimeout(r,120))
  }
}

// The accessibility tree, made shorter without losing what a step can target or a reader needs:
// empty wrappers go, a link keeps its address on its own line, and a table row drops cells its name already says.
export function compact(text){
  const lines=String(text).split('\n'), out=[]
  const wrapper=/^- (?:list|listitem|article|cell|row|rowgroup|generic|paragraph|group|region|navigation|banner|contentinfo|complementary|main|section|table|separator|img|figure|strong|emphasis|mark|time):?$/
  let row=null, rowDepth=-1
  for(let i=0;i<lines.length;i++){
    const depth=lines[i].search(/\S/), line=lines[i].trim()
    if(depth<0)continue
    if(depth<=rowDepth){row=null;rowDepth=-1}
    if(wrapper.test(line))continue
    const indent=' '.repeat(Math.min(depth,12))
    const link=/^- link( "(?:[^"\\]|\\.)*")?:?$/.exec(line), next=lines[i+1]?.trim()
    if(link&&next?.startsWith('- /url: ')){out.push(indent+'- link'+(link[1]||'')+' → '+next.slice(8));i++;continue}
    const named=/^- row "((?:[^"\\]|\\.)*)"/.exec(line)
    if(named){row=named[1];rowDepth=depth}
    else if(row!==null){
      const cell=/^- (?:cell|time|strong|emphasis|text)(?::)? ?"?((?:[^"\\]|\\.)*?)"?:?$/.exec(line)
      if(cell&&cell[1]&&row.includes(cell[1]))continue
    }
    out.push(indent+line)
  }
  return out.join('\n')
}

// One step on an open page. The flow runner and the work browser both use it.
// `allow` decides which addresses goto may open; the snapshot step returns the structure it read.
export async function act(page,s,{timeout,secrets={},masked=[],picture,structure,allow,target,find=locate}){
  const where=s.target?await find(page,s.target,s.action):undefined
  if(s.action==='goto'){
    const next=new URL(s.path,target)
    if(!allow(next))throw Error('goto는 같은 사이트 안의 경로만 지원합니다 · 다른 사이트는 따로 여세요.')
    await page.goto(next.href,{waitUntil:'domcontentloaded'})
  }
  else if(s.action==='fill'){
    const real=secretRef.test(s.value)?secrets[s.value]:s.value
    await where.fill(real,{timeout})
    if(real!==s.value)masked.push(where)
  }
  else if(s.action==='select')await where.selectOption({label:s.value},{timeout}).catch(()=>where.selectOption(s.value,{timeout}))
  else if(s.action==='press')await (where?where.press(s.key,{timeout}):page.keyboard.press(s.key))
  else if(s.action==='wait')await page.waitForTimeout(s.ms)
  else if(s.action==='waitFor')await where.first().waitFor({state:'visible',timeout})
  else if(s.action==='shot')await picture(s.name)
  else if(s.action==='snapshot')return await structure(where)
  else if(s.action==='scroll'){
    if(where)await where.first().scrollIntoViewIfNeeded({timeout})
    else await page.evaluate(([to,by])=>to==='top'?scrollTo(0,0):to==='bottom'?scrollTo(0,document.documentElement.scrollHeight):scrollBy(0,by),[s.to,s.by])
  }
  else if(s.action==='expectText')await page.getByText(s.text).first().waitFor({state:'visible',timeout})
  else if(s.action==='expectUrl')await page.waitForURL(u=>u.href.includes(s.text),{timeout})
  else if(s.action==='expect'){
    if(s.count!==undefined)await until(async()=>await where.count()===s.count,timeout,'개수 불일치 · 기대 '+s.count+' · 실제 '+await where.count())
    else await where.first().waitFor({state:s.hidden?'hidden':'visible',timeout})
    if(s.text)await until(async()=>(await where.first().innerText()).includes(s.text),timeout,
      '문구 불일치 · 실제 '+JSON.stringify((await where.first().innerText().catch(()=>'')).slice(0,160)))
    if(s.value)await until(async()=>await where.first().inputValue()===s.value,timeout,'입력값 불일치')
  }
  else await where[s.action]({timeout})
}

// `seams` is for tests only: it is a second argument, so no request from a session can set it.
export async function flow({url,steps,size,secrets={},state,keepState,window:shown,show},seams={}){
  const open=seams.open||visibleBrowser
  const target=siteUrl(url)
  // A site outside this machine is used at a person's pace and starts from the state its login left.
  const outside=seams.outside??!loopback(target.hostname)
  const todo=plan(steps)
  if(outside&&(Object.keys(secrets).length||todo.some(s=>typeof s.value==='string'&&secretRef.test(s.value))))
    throw Error('외부 사이트에는 보관 값을 입력하지 않습니다 · 로그인은 qwen browser login 주소')
  const [width,height]=/^(\d{3,4})x(\d{3,4})$/.exec(size||'1280x800')?.slice(1).map(Number)||[]
  if(!(width>=320&&width<=2560&&height>=320&&height<=1600))throw Error('--size 는 320x320 ~ 2560x1600 입니다.')
  for(const s of todo)if(typeof s.value==='string'&&secretRef.test(s.value)&&!(s.value in secrets))throw Error('등록되지 않은 로그인 · '+s.value)
  const values=Object.entries(secrets).filter(([,v])=>typeof v==='string'&&v.length>=3).sort((a,b)=>b[1].length-a[1].length)
  const guarded=values.length>0
  // Nothing typed from the store may come back in a result.
  const redact=text=>values.reduce((t,[ref,v])=>t.split(v).join('['+ref+']'),String(text))
  // A site that turns the windowless browser away is used in a window the owner can watch.
  const windowed=shown===true
  // Its window stays hidden unless the owner asked to watch (--show).
  const {browser,runtime}=windowed?await open({hidden:show!==true}).then(browser=>({browser,runtime:{engine:show===true?'Chromium 창':'Chromium 숨긴 창',version:browser.version(),headless:false}})):await launch()
  let refused=0
  const started=Date.now(), results=[], shots=[], consoleErrors=new Set(), failed=new Set(), masked=[]
  const note=(set,text)=>{if(set.size<8)set.add(redact(String(text).replace(/\s+/g,' ').slice(0,200)))}
  let page, snapshot, failure, kept
  try{
    const context=await browser.newContext({acceptDownloads:false,viewport:{width,height},
      ...(state?{storageState:state}:{})})
    context.setDefaultTimeout(5000)
    context.setDefaultNavigationTimeout(limits.stepMs)
    if(outside)await guard(context,target)
    else await context.route('**/*',async route=>{
      const request=route.request(), u=new URL(request.url())
      if(u.protocol==='data:'||u.protocol==='blob:')return route.continue()
      // A local app may call its own API on another local port.
      if(loopback(u.hostname))return route.continue()
      // Stored credentials are typed only where nothing can leave this machine.
      if(guarded||!['GET','HEAD'].includes(request.method()))return route.abort()
      return route.continue()
    })
    if(!outside)await context.routeWebSocket(/.*/,ws=>{try{loopback(new URL(ws.url()).hostname)?ws.connectToServer():ws.close()}catch{ws.close()}})
    page=await context.newPage()
    page.on('console',m=>{if(m.type()==='error')note(consoleErrors,m.text())})
    page.on('pageerror',e=>note(consoleErrors,e.message))
    page.on('response',r=>{if(outside&&r.frame()===page.mainFrame()&&r.request().isNavigationRequest())refused=[401,403,429,503].includes(r.status())?r.status():0})
    page.on('response',r=>{if(r.status()>=400&&(outside?new URL(r.url()).hostname===target.hostname:loopback(new URL(r.url()).hostname)))note(failed,r.request().method()+' '+new URL(r.url()).pathname+' → '+r.status())})
    const picture=async id=>{
      const png=await page.screenshot({type:'png',timeout:5000,mask:masked,maskColor:'#888888'})
      shots.push({id,width,height,png:png.toString('base64')})
    }
    const structure=async where=>{
      const text=compact(await (where?where.first():page.locator('body')).ariaSnapshot({timeout:4000}))
      if(text.length<=limits.structure)return redact(text)
      return redact(text.slice(0,limits.structure).replace(/\n[^\n]*$/,''))+'\n… 구조가 길어 '+text.length+'자 중 앞 '+limits.structure+'자만 보입니다 · 필요한 부분만 보려면 {"snapshot":"css=table"} 또는 {"snapshot":"role=main"} 처럼 대상을 지정하세요'
    }
    await page.goto(target.href,{waitUntil:'domcontentloaded'})
    for(const [i,s] of todo.entries()){
      if(Date.now()-started>limits.totalMs){failure={i,error:'전체 제한 시간 '+limits.totalMs/1000+'초 초과'};break}
      const at=Date.now(), timeout=s.timeout??(outside?10000:5000)
      try{
        if(outside&&!['wait','shot','snapshot','expect','expectText','expectUrl','waitFor'].includes(s.action))await pace()
        const shot=await act(page,s,{timeout,secrets,masked,picture,structure,allow:next=>next.origin===target.origin,target})
        if(s.action==='snapshot')snapshot=shot
        results.push({i:i+1,step:describe(s),ok:true,ms:Date.now()-at})
      }catch(e){
        // Playwright's message names the locator and what it found. Keep its first lines.
        const error=redact(String(e.message).replace(/\x1b\[[0-9;]*m/g,'').split('\n').map(l=>l.trim()).filter(Boolean).slice(0,4).join(' · ').slice(0,600))
        results.push({i:i+1,step:describe(s),ok:false,ms:Date.now()-at,error})
        failure={i:i+1,error}
        break
      }
    }
    if(failure){
      await picture('failure').catch(()=>{})
      snapshot=await structure().catch(()=>snapshot)
    }
    // A site's state is kept even when a later step failed: the login it carries is still good.
    // A page asking for a password ends logged out: keeping it would replace the site's good login.
    const loggedOut=outside&&await page.locator('input[type=password]').filter({visible:true}).count().catch(()=>0)
    if(keepState&&(outside||!failure)&&!loggedOut)kept=await context.storageState()
    return {ok:!failure,steps:results,total:todo.length,ms:Date.now()-started,url:redact(page.url()),title:redact(await page.title().catch(()=>'')),
      snapshot,consoleErrors:[...consoleErrors],failedRequests:[...failed],shots,runtime,saved:Boolean(kept),...(kept?{state:kept}:{}),
      ...(refused?{blocked:refused}:{}),...(windowed?{window:true}:{})}
  }catch(e){
    return {ok:false,steps:results,total:todo.length,ms:Date.now()-started,errors:[redact(String(e.message).split('\n')[0].slice(0,300))],
      consoleErrors:[...consoleErrors],failedRequests:[...failed],shots,runtime}
  }finally{await browser.close()}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  // The request arrives on standard input: arguments are visible to other processes.
  let input=''
  for await(const chunk of process.stdin)input+=chunk
  try{console.log(JSON.stringify(await flow(JSON.parse(input))))}
  catch(e){console.log(JSON.stringify({ok:false,steps:[],total:0,errors:[String(e.message).split('\n')[0].slice(0,300)],shots:[]}))}
}
