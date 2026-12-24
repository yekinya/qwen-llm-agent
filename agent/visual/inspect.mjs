import {launch,probe,renderer} from './runtime.mjs'
import {recipe,sequence} from './capture.mjs'
import {PNG} from 'pngjs'
import {pathToFileURL} from 'node:url'

// Runs only trusted inspector code. Page scripts stay in a clean sandboxed browser.
function metrics(bytes) {
  const {data,width,height}=PNG.sync.read(bytes)
  const colors=new Map()
  let sum=0, squares=0, count=0
  for(let y=0;y<height;y+=3) for(let x=0;x<width;x+=3){
    const i=(y*width+x)*4
    const v=(data[i]*3+data[i+1]*6+data[i+2])/10
    sum+=v; squares+=v*v; count++
    const k=(data[i]>>3)*1024+(data[i+1]>>3)*32+(data[i+2]>>3)
    colors.set(k,(colors.get(k)||0)+1)
  }
  return {width,height,colors:colors.size, dominant:+(100*Math.max(...colors.values())/count).toFixed(2),
    contrast:+Math.sqrt(Math.max(0,squares/count-(sum/count)**2)).toFixed(2)}
}
export async function inspect({url,kind,options}) {
  if(kind==='status'&&url===''&&options===undefined)return probe()
  const target=new URL(url)
  if(!['website','game','landscape','detail','capture'].includes(kind) || target.protocol!=='http:' ||
     !['127.0.0.1','localhost','[::1]'].includes(target.hostname) || target.username || target.password ||
     !(+target.port>=1024)) throw Error('검증은 로컬 개발 서버만 지원합니다.')
  const plan=kind==='capture'?recipe(options):undefined
  const graphics=kind!=='website'&&!plan
  const {browser,runtime}=await launch()
  const errors=new Set(), shots=[]
  const fail=s=>{if(errors.size<7)errors.add(String(s).replace(/[\r\n]+/g,' ').slice(0,170))}
  try {
    const context=await browser.newContext({acceptDownloads:false,serviceWorkers:'block',viewport:plan?.viewport??{width:1100,height:688}})
    await context.route('**/*',async r=>{
      const req=r.request(), u=new URL(req.url())
      if(!['GET','HEAD'].includes(req.method()) || (u.origin!==target.origin &&
        !(u.origin==='https://cdn.jsdelivr.net' && u.pathname.startsWith('/npm/three@')))){
        return r.abort()
      }
      await r.continue()
    })
    await context.routeWebSocket(/.*/, ws=>ws.close())
    if(!plan)await context.addInitScript(()=>{
      const state={draws:0,triangles:0,maxDraws:0,maxTriangles:0,programs:0,errors:[],frames:0,first:0,flat:0}
      window.__qwenQA=state
      let lastDraws=0,lastTriangles=0
      function tick(t){
        state.first ||= t
        state.frames++
        state.maxDraws=Math.max(state.maxDraws,state.draws-lastDraws)
        state.maxTriangles=Math.max(state.maxTriangles,state.triangles-lastTriangles)
        lastDraws=state.draws
        lastTriangles=state.triangles
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
      // A 2D canvas game draws without WebGL. Count its calls so it is not judged as a missing 3D scene.
      const flat=globalThis.CanvasRenderingContext2D?.prototype
      if(flat)for(const name of ['fillRect','drawImage','fill','stroke','fillText']){
        const draw=flat[name]
        flat[name]=function(...args){state.flat++;return draw.apply(this,args)}
      }
      const proto=globalThis.WebGL2RenderingContext?.prototype
      if(!proto)return
      const old=proto.linkProgram
      proto.linkProgram=function(p){old.call(this,p);state.programs++;if(!this.getProgramParameter(p,this.LINK_STATUS))state.errors.push(this.getProgramInfoLog(p))}
      for(const name of ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced']){
        const draw=proto[name]
        proto[name]=function(...args){
          state.draws++
          const n=args[name.includes('Elements')?1:2]
          const faces=args[0]===this.TRIANGLES?Math.floor(n/3):
            (args[0]===this.TRIANGLE_STRIP||args[0]===this.TRIANGLE_FAN)?Math.max(0,n-2):0
          state.triangles+=faces*(name.endsWith('Instanced')?args.at(-1):1)
          return draw.apply(this,args)
        }
      }
    })
    const page=await context.newPage()
    runtime.renderer=await renderer(page)
    page.on('pageerror',e=>fail(e.message))
    page.on('console',m=>{if(m.type()==='error' && !/favicon\.ico/.test(m.location().url))fail(m.text())})
    page.on('response',r=>{if(r.status()>=400 && !r.url().endsWith('/favicon.ico'))fail('HTTP '+r.status()+' '+new URL(r.url()).pathname)})
    page.on('requestfailed',r=>{if(r.failure()?.errorText!=='net::ERR_ABORTED')fail('요청 실패 '+new URL(r.url()).pathname)})
    await page.goto(target.href,{waitUntil:'domcontentloaded',timeout:13500})
    if(plan){
      await page.waitForLoadState('load',{timeout:4000}).catch(()=>fail('페이지 로딩 시간 초과'))
      await sequence(page,plan,shots,PNG)
      let pdf
      if(plan.pdf){
        const bytes=await page.pdf({format:plan.pdf,printBackground:true,preferCSSPageSize:true}).catch(e=>fail('PDF 저장 실패 · '+String(e.message).split('\n')[0].slice(0,120)))
        if(bytes?.length>12*1024*1024)fail('PDF가 12MB를 넘습니다.')
        else if(bytes)pdf=Buffer.from(bytes).toString('base64')
      }
      return {ok:!errors.size,errors:[...errors],shots,runtime,plan,pdf}
    }
    async function capture(id) {
      await page.waitForTimeout(500)
      const details=await page.evaluate(()=>{
        const gl=window.__qwenQA, canvas=document.querySelector('canvas'), overlay=document.querySelector('#loading,[data-loading="true"]')
        return {draws:gl.draws,flat:gl.flat,programs:gl.programs,triangles:gl.triangles,maxDraws:gl.maxDraws,maxTriangles:gl.maxTriangles,errors:gl.errors.slice(0,3),
          width:canvas?.width, height:canvas?.height, overflow:document.documentElement.scrollWidth-innerWidth,
          fps:Math.round(gl.frames*1000/Math.max(1,performance.now()-gl.first)),
          stalled:!!overlay && overlay.getBoundingClientRect().height>0 && +getComputedStyle(overlay).opacity>.5 && getComputedStyle(overlay).visibility!=='hidden',
          broken:Array.from(document.images).filter(x=>x.complete&&!x.naturalWidth).length,
          text:document.body.innerText.trim().length}
      })
      const png=await page.screenshot({timeout:5500})
      const stats=metrics(png)
      if(details.stalled || details.broken) fail(id+' · 로딩 잔류 또는 이미지 디코딩 실패')
      if(details.overflow>2) fail(id+' · 가로 넘침 '+details.overflow+'px')
      if(details.errors.length)fail('GLSL 링크 오류')
      if(graphics && !flatGame && (!details.width || !details.height || !details.draws || !details.programs))fail(id+' · WebGL2 렌더링 미확인')
      if(flatGame && (!details.width || !details.height))fail(id+' · 캔버스 크기 미확인')
      if(stats.dominant>99.6 || stats.contrast<2 || (graphics && !flatGame && (stats.dominant>91 || stats.colors<48)))fail(id+' · 단색 또는 화면 정보 부족')
      const image=await page.screenshot({type:'jpeg',quality:kind==='detail'?90:78,timeout:5500})
      shots.push({id,...details,...stats,jpeg:image.toString('base64')})
    }
    let flatGame=false
    await page.waitForFunction(kind==='game' ? ()=>window.__qwenQA.draws>0||window.__qwenQA.flat>0 : graphics ? ()=>window.__qwenQA.draws>0 : ()=>document.readyState==='complete',null,{timeout:6000}).catch(()=>fail('첫 화면 시간 초과'))
    if(kind==='game')flatGame=await page.evaluate(()=>!window.__qwenQA.draws&&window.__qwenQA.flat>0)
    await page.waitForFunction(()=>{const e=document.querySelector('#loading');return !e||!e.offsetHeight||+getComputedStyle(e).opacity<0.1},null,{timeout:3000}).catch(()=>{})
    await capture('start')
    if(flatGame){
      // Start, then hold a direction and compare the frame and the draw count.
      await page.keyboard.press('Space')
      await page.waitForTimeout(250)
      await page.keyboard.down('ArrowRight');await page.waitForTimeout(700);await page.keyboard.up('ArrowRight')
      await capture('move')
      const moved=shots.at(-1)
      if(shots[0].jpeg===moved.jpeg || moved.flat===shots[0].flat)fail('입력 후 화면 갱신 미확인')
    } else if(graphics) {
      const drag=async(x,y)=>{
        await page.mouse.move(500,320);await page.mouse.down();await page.mouse.move(x,y,{steps:9});await page.mouse.up()
      }
      if(kind==='detail'){
        await drag(500,165)
        await capture('upper')
        await drag(500,475)
      }
      await page.keyboard.down('w');await page.waitForTimeout(850);await page.keyboard.up('w')
      await drag(...(kind==='detail'?[660,470]:[595,341]))
      await capture('move')
      const moved=shots.at(-1)
      if(shots[0].jpeg===moved.jpeg || moved.draws===shots[0].draws)fail('입력 후 화면 갱신 미확인')
      if(kind==='detail'){
        // Leave the controls alone. A different frame alone cannot prove the requested motion.
        await page.waitForTimeout(900)
        await capture('later')
      }
      const last=shots.at(-1)
      // A single full-screen triangle or quad can contain an entire ray-marched scene.
      if(last.maxDraws===1 && last.programs===1 && last.maxTriangles>2 && last.maxTriangles<=512)
        fail('단일 저폴리 메시만 관측됨 · 형태와 공간 구성 재검토 필요')
    } else {
      await page.keyboard.press('Tab')
      await page.setViewportSize({width:390,height:844})
      await capture('mobile')
      // Expand only the native disclosure widget. Never activate unrelated page actions.
      // Keep the original element because it stops matching :not([open]) on Enter.
      const disclosure=await page.$('details:not([open]) > summary:visible')
      if(disclosure){
        await disclosure.focus()
        await page.keyboard.press('Enter')
        if(await disclosure.evaluate(s=>s.parentElement.open))await capture('expanded')
        else fail('키보드로 상세 정보가 열리지 않음')
      }
    }
    return {ok:!errors.size,errors:[...errors],shots,runtime,flat:flatGame}
  }catch(e){
    fail(String(e.message).split('\n')[0])
    return {ok:false,errors:[...errors],shots,runtime,plan}
  }finally{await browser.close()}
}
if (process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(await inspect(JSON.parse(process.argv[2])))) }
  catch(e) {console.log(JSON.stringify({ok:false,errors:[String(e.message).split('\n')[0].slice(0,200)],shots:[]}))}
}
