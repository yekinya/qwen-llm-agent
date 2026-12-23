import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {readFileSync} from 'node:fs'
import {execFileSync,spawn} from 'node:child_process'

const home=fileURLToPath(new URL('.',import.meta.url))
const cache=join(home,'.cache')
const modules=join(home,'node_modules')
const json=file=>JSON.parse(readFileSync(file,'utf8'))

// Installation is an explicit host operation, never part of an inspection request.
export function setup(){
  if(process.env.QWEN4_SANDBOX_MODE || process.env.QWEN4_INSPECT_ENDPOINT)
    throw Error('공통 설치는 세션 밖 터미널에서 qwen browser setup을 실행하세요. 설치 확인은 qwen browser status')
  const run=(bin,args)=>execFileSync(bin,args,{cwd:home,stdio:'inherit',timeout:300000,
    env:{...process.env,PLAYWRIGHT_BROWSERS_PATH:cache,PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT:'60000'}})
  const deps=json(join(home,'package.json')).dependencies
  const ready=Object.entries(deps).every(([name,version])=>{
    try{return json(join(modules,name,'package.json')).version===version}catch{return false}
  })
  if(!ready)run('npm',['ci','--ignore-scripts','--no-audit','--no-fund'])
  run(process.execPath,[join(modules,'playwright-core','cli.js'),'install','chromium'])
}

// A site that refuses windowless browsers still gets a real window. For work the owner only reads the result of,
// that window is kept hidden (macOS): it never covers what the owner is doing or takes the keyboard.
export async function visibleBrowser({hidden=false}={}){
  process.env.PLAYWRIGHT_BROWSERS_PATH=cache
  const {chromium}=await import('playwright-core')
  const options={headless:false,chromiumSandbox:true,timeout:8500,
    args:['--disable-extensions','--disable-background-networking']}
  let browser
  try{browser=await chromium.launch(options)}
  catch(e){
    if(!/Executable doesn't exist/.test(e.message))throw e
    browser=await chromium.launch({...options,channel:'chrome'})
  }
  if(hidden&&process.platform==='darwin')keepHidden(browser)
  return browser
}

// One disposable profile and one app window. No shared cookies, extension
// state, tab strip or address bar. Only routed resources can load.
export async function appWindow(origin,settings){
  process.env.PLAYWRIGHT_BROWSERS_PATH=cache
  const {chromium}=await import('playwright-core')
  const options={...settings,headless:false,chromiumSandbox:true,timeout:12000,
    ignoreDefaultArgs:['--enable-automation'],
    args:['--app='+origin+'/', '--window-size=1320,920','--disable-extensions',
      '--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']}
  try{return await chromium.launchPersistentContext('',options)}
  catch(e){
    if(!/Executable doesn't exist/.test(e.message))throw e
    return chromium.launchPersistentContext('',{...options,channel:'chrome'})
  }
}

// The work browser's window: hidden while the owner leaves the work to it, shown when they want to watch or join in.
export function windowControl(browser){
  let pid, watcher
  try{pid=execFileSync('/usr/bin/pgrep',['-n','-P',String(process.pid),'-f','Chrom']).toString().trim()}catch{}
  const mac=process.platform==='darwin'&&/^\d+$/.test(pid||'')
  const script=fileURLToPath(new URL('./keep-hidden.js',import.meta.url))
  const control={
    shown:true,
    hide(){
      control.shown=false
      if(!mac||watcher)return
      watcher=spawn('/usr/bin/osascript',['-l','JavaScript',script,pid,'86400'],{stdio:'ignore'})
      watcher.on('error',()=>{}).on('exit',()=>{watcher=undefined})
    },
    show(){
      control.shown=true
      watcher?.kill();watcher=undefined
      if(!mac)return
      // Brought to the front once, as a window the owner asked to see.
      spawn('/usr/bin/osascript',['-l','JavaScript','-e',`ObjC.import('AppKit');const a=$.NSRunningApplication.runningApplicationWithProcessIdentifier(${pid});if(!a.isNil()){a.unhide;a.activateWithOptions($.NSApplicationActivateIgnoringOtherApps)}`],{stdio:'ignore'}).on('error',()=>{})
    },
  }
  browser.on('disconnected',()=>{watcher?.kill();watcher=undefined})
  return control
}

function keepHidden(browser){
  windowControl(browser).hide()
}

export async function launch(){
  // Playwright reads its browser registry once, at module initialization.
  process.env.PLAYWRIGHT_BROWSERS_PATH=cache
  const {chromium}=await import('playwright-core')
  const options={headless:true,chromiumSandbox:true,timeout:9000,
    args:['--enable-webgl','--disable-background-networking','--disable-extensions',
      ...(process.platform==='darwin'?['--enable-gpu']:[])]}
  let browser,engine='Chrome Headless Shell'
  try{browser=await chromium.launch(options)}
  catch(e){
    if(!/Executable doesn't exist/.test(e.message))throw e
    // Retain the pre-setup path for existing Chrome users. Never retry a crash
    // or a sandbox failure with relaxed flags.
    engine='시스템 Chrome (전용 브라우저 설치는 qwen browser setup)'
    try{browser=await chromium.launch({...options,channel:'chrome'})}
    catch{throw Error('브라우저 실행 불가 · 세션 밖에서 qwen browser setup 후 status 확인')}
  }
  return {browser,runtime:{engine,version:browser.version(),headless:true}}
}

// Probe an empty page before navigation, without consuming the app's canvas.
export function renderer(page){
  return page.evaluate(()=>{
    const gl=document.createElement('canvas').getContext('webgl2')
    if(!gl)return null
    const ext=gl.getExtension('WEBGL_debug_renderer_info')
    return gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL??gl.RENDERER)
  })
}

export async function probe(){
  const {browser,runtime}=await launch()
  try{
    const page=await browser.newPage({viewport:{width:400,height:260}})
    runtime.renderer=await renderer(page)
    await page.screenshot({timeout:3500})
    return {ok:true,runtime}
  }finally{await browser.close()}
}
