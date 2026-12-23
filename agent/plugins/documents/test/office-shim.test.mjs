import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {EventEmitter} from 'node:events'
import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {launch} from '../../../visual/runtime.mjs'
import {fromMarkdown} from '../src/focus.mjs'
import {encode,decode} from '../office/shim/codec.js'
import electron,{ipcMain,BrowserWindow,webContents} from '../office/shim/main.mjs'
import {attachIpc} from '../office/ipc-host.mjs'

const plugin=fileURLToPath(new URL('../',import.meta.url))
const origin='https://office.local'

test('codec · nested buffers, typed views and byte offsets',()=>{
  const bytes=Uint8Array.of(99,0,1,255,88)
  const value={nested:[bytes.subarray(1,4),{raw:bytes.buffer,buf:Buffer.from(bytes).subarray(2)}],
    view:new DataView(bytes.buffer,1,3),date:new Date(0),skip:()=>{}}
  const encoded=encode(value)
  assert.deepEqual(encoded.nested[0],{__qwenBytes:'AAH/',type:'Uint8Array'})
  const result=decode(JSON.parse(JSON.stringify(encoded)))
  assert.deepEqual(result.nested,value.nested)
  assert.ok(Buffer.isBuffer(result.nested[1].buf))
  assert.ok(result.view instanceof DataView)
  assert.deepEqual(new Uint8Array(result.view.buffer),bytes.slice(1,4))
  assert.equal(result.date,value.date.toISOString())
  assert.equal('skip' in result,false)
  for(const Type of [Int8Array,Uint8ClampedArray,Int16Array,Uint16Array,Int32Array,Uint32Array,
    globalThis.Float16Array,Float32Array,Float64Array,BigInt64Array,BigUint64Array].filter(Boolean)){
    const empty=new Type(0)
    const data=new Type(2)
    new Uint8Array(data.buffer).fill(13)
    assert.deepEqual(decode(encode([empty,data])),[empty,data])
  }
})

test('main · offline services and in-memory clipboard',async()=>{
  const {app,net,shell,clipboard,nativeImage,dialog}=electron
  assert.equal(app.getPath('userData'),join(plugin,'.local/ieum-data/userData'))
  assert.equal(app.getLocale(),'ko')
  assert.deepEqual(await dialog.showSaveDialog(),{canceled:true})
  assert.throws(()=>net.fetch('https://example.invalid'),/network blocked/)
  await assert.rejects(shell.openPath('/w/test.docx'),/blocked/)
  const bytes=Buffer.from([1,2,3])
  clipboard.write({text:'글',html:'<p>글</p>',image:nativeImage.createFromBuffer(bytes)})
  assert.equal(clipboard.readText(),'글')
  assert.equal(clipboard.readHTML(),'<p>글</p>')
  assert.deepEqual(clipboard.readImage().toPNG(),bytes)
  clipboard.clear()
  assert.ok(clipboard.readImage().isEmpty())
})

test('host · check the frame origin and block dispatch after close',async t=>{
  const page=new EventEmitter()
  const frame={url:()=>origin+'/'}
  page.mainFrame=()=>frame
  page.exposeBinding=(key,fn)=>{page[key]=fn}
  const host=await attachIpc(page)
  t.after(()=>{host.close();ipcMain.removeHandler('one')})
  const wc=host.webContents
  assert.equal(webContents.fromId(wc.id),wc)
  assert.equal(BrowserWindow.fromWebContents(wc).webContents,wc)
  ipcMain.handleOnce('one',e=>[e.sender.id,e.senderFrame])
  const message={kind:'invoke',channel:'one',args:[]}
  for(const url of ['about:blank','http://office.local/','https://office.local:444/','https://office.local.invalid/']){
    assert.ok((await page.qwenIpc({frame:{url:()=>url}},message)).error)
  }
  assert.deepEqual(await page.qwenIpc({frame},message),{value:[wc.id,null]})
  assert.deepEqual(await page.qwenIpc({frame},message),{value:null})
  page.emit('close')
  assert.ok(wc.isDestroyed())
  assert.equal(webContents.fromId(wc.id),null)
  assert.ok((await page.qwenIpc({frame},message)).error)
})

async function openPage(t,serve){
  const {browser}=await launch()
  const errors=[],external=[]
  t.after(async()=>{
    await browser.close()
    assert.deepEqual(errors,[])
    assert.deepEqual(external,[])
  })
  const page=await browser.newPage({locale:'ko-KR',serviceWorkers:'block',viewport:{width:1360,height:880}})
  page.setDefaultTimeout(15000)
  page.on('pageerror',e=>errors.push(e.message))
  await page.context().route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin!==origin){external.push(url.href);return route.abort()}
    return route.fulfill(serve(url.pathname)??{status:404,body:''})
  })
  return page
}

test('IPC · bytes, overrides, events, one-shot handlers and unknown channels',{timeout:30000},async t=>{
  const bundle=await build({entryPoints:[join(plugin,'office/shim/renderer.js')],bundle:true,write:false,globalName:'electron'})
  const page=await openPage(t,path=>{
    if(path==='/')return {contentType:'text/html',body:'<script src="/renderer.js"></script>'}
    if(path==='/renderer.js')return {contentType:'text/javascript',body:bundle.outputFiles[0].text}
  })
  const unknown=[]
  ipcMain.handle('echo',()=>{throw Error('overridden')})
  ipcMain.once('ping',(e,data)=>e.reply('pong',data))
  t.after(()=>{ipcMain.removeHandler('echo');ipcMain.removeAllListeners('ping')})
  const host=await attachIpc(page,{handlers:{
    echo:(e,bytes)=>({length:bytes.length,bytes:Buffer.from(bytes)}),
    fail:()=>{throw Error('test error')},
  },onUnhandled:ch=>unknown.push(ch)})
  const wc=host.webContents
  await page.goto(origin+'/')
  const result=await page.evaluate(async()=>{
    const {ipcRenderer:ipc}=window.electron
    const {length,bytes}=await ipc.invoke('echo',Uint8Array.of(9,0,255))
    window.events=[]
    ipc.once('change',(e,data)=>window.events.push([e.sender,...data]))
    const pong=new Promise(resolve=>ipc.on('pong',(e,data)=>resolve(data)))
    ipc.send('ping','ok')
    return {length,bytes:[...bytes],typed:bytes instanceof Uint8Array,pong:await pong,
      missing:[await ipc.invoke('unknown'),await ipc.invoke('unknown')]}
  })
  assert.deepEqual(result,{length:3,bytes:[9,0,255],typed:true,pong:'ok',missing:[null,null]})
  assert.deepEqual(unknown,['unknown'])
  await wc.send('change',new Uint16Array([1,400]))
  await host.emit('change',[2])
  assert.deepEqual(await page.evaluate(()=>window.events),[[null,1,400]])
  await assert.rejects(page.evaluate(()=>window.electron.ipcRenderer.invoke('fail')),/test error/)
  await assert.rejects(page.evaluate(()=>window.electron.ipcRenderer.sendSync('sync')),/sendSync/)
  host.close()
  assert.ok(wc.isDestroyed())
  assert.equal(webContents.fromId(wc.id),null)
})

const skip=existsSync(join(plugin,'.local/ieum-cli'))?false:'이음오피스 소스가 필요합니다.'
test('Docs · build and open a synthetic DOCX in the Korean editor',{skip},async t=>{
  execFileSync(process.execPath,['scripts/build-office.mjs','docs'],{cwd:plugin})
  const dir=join(plugin,'.local/office/docs')
  const metadata=JSON.parse(readFileSync(join(dir,'build.json'),'utf8'))
  assert.equal(metadata.app,'docs')
  assert.equal(metadata.commit,JSON.parse(readFileSync(join(plugin,'vendor/ieumoffice/manifest.json'),'utf8')).source.commit)
  const docx=await fromMarkdown('# 제목\n\n본문','docx')
  const page=await openPage(t,path=>{
    if(path==='/__file/test.docx')return {body:docx,contentType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}
    const file=join(dir,path==='/'?'index.html':path)
    if(existsSync(file))return {path:file}
  })
  const host=await attachIpc(page,{handlers:{
    'app:get-language':()=>'ko','app:get-theme':()=>'light',
    'ai:get-settings':()=>({provider:'auto',providers:{}}),
    'docs:consume-pending-open':()=>({path:'/w/test.docx',name:'test.docx',dataUrl:origin+'/__file/test.docx',hash:'x'}),
  }})
  await page.goto(origin+'/')
  await page.locator('.ribbon-tab').filter({hasText:/^삽입$/}).waitFor()
  await page.locator('.ProseMirror').filter({hasText:'본문'}).first().waitFor()
  assert.equal(await page.evaluate(()=>window.qwenAgent.kind),'docs')
  assert.equal(await page.evaluate(async()=>(await window.aiOfficeEditorChoice.get()).aiFeatures),false)
  assert.ok(await page.evaluate(async()=>(await document.fonts.load('16px "UI Pretendard"')).length>0))
  await host.emit('app:theme-changed','dark')
  assert.equal(await page.getAttribute('html','data-theme'),'dark')
})
