import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {recipe} from '../../visual/capture.mjs'
import {verify} from '../../visual/client.mjs'
import {manualCommand,selectManuals} from '../../defaults/manuals/index.mjs'

const agent=fileURLToPath(new URL('../..',import.meta.url))
const cli=join(agent,'bin/qwen')
const installed=existsSync(join(agent,'visual/.cache'))
const page=`<!doctype html><meta name="viewport" content="width=device-width">
<style>body{margin:0;background:#f00;height:200vh}</style>
<script>
document.onkeydown=()=>document.body.style.background='#00f'
document.onkeyup=()=>document.body.style.background='#0f0'
document.onclick=()=>document.body.style.background='#ff0'
document.onscroll=()=>document.body.style.background='#0ff'
</script>`
function project(t){
  const base=realpathSync(mkdtempSync(join(tmpdir(),'qwen-headless-')))
  t.after(()=>rmSync(base,{recursive:true,force:true}))
  mkdirSync(join(base,'page'))
  writeFileSync(join(base,'page/index.html'),page)
  return base
}
function run(cwd,...args){
  const result=spawnSync(cli,args,{cwd,encoding:'utf8',timeout:30000})
  assert.equal(result.status,0,result.stderr+result.stdout)
  return result.stdout
}
const receipt=folder=>JSON.parse(readFileSync(join(folder,'report.json'),'utf8'))

test('capture help and bounded user inputs are independent of the preview',()=>{
  assert.match(manualCommand('browser'),/qwen browser capture/)
  assert.ok(selectManuals('브라우저 스크린샷 촬영').files.includes('quality/references/browser.md'))
  assert.ok(!selectManuals('git 상태 확인').files.includes('quality/references/browser.md'))
  assert.deepEqual(recipe(['--size','390x844','--scroll','-83']).steps,[{type:'scroll',dy:-83}])
  assert.deepEqual(recipe(['--click','10,20','--type','a@b.kr','--hover','30,40']).steps,
    [{type:'click',points:[10,20]},{type:'type',text:'a@b.kr',ms:250},{type:'hover',points:[30,40]}])
  for(const text of ['','a\nb','x'.repeat(81)])assert.throws(()=>recipe(['--type',text]))
  for(const args of [['--size','9000x9000'],['--key','Control+W'],['--eval','bad()'],['--path','foo'],
    ['--delay','-1'],['--click','1280,0'],['--clip','1100,0,200,10'],['--drag','1,2,3,4,5'],
    ['--wait','4000','--wait','4000','--wait','4000'],['--wait','1','--wait','1','--wait','1','--wait','1','--wait','1'],
    ['--size'],['--key',{}]])assert.throws(()=>recipe(args))
})

test('no external URL, model endpoint, escaped folder or unsupported broker options',async t=>{
  const base=project(t)
  symlinkSync(tmpdir(),join(base,'escape'))
  for(const target of ['https://example.org/','../','escape','file:///etc/']){
    const result=await verify({base,target,kind:'capture',options:[]})
    assert.equal(result.ok,false)
  }
  const {inspect}=await import('../../visual/inspect.mjs')
  for(const url of ['http://example.org:4200','http://127.0.0.1:80/','http://me@localhost:9000/']){
    await assert.rejects(inspect({url,kind:'capture',options:[]}),/로컬 개발 서버/)
  }
  await assert.rejects(inspect({url:'http://localhost:5000',kind:'capture',options:['--eval','1']}),/옵션/)
})

test('headless CLI saves lossless ordered key-down, release, click and scroll evidence', {skip:!installed},async t=>{
  const base=project(t)
  const out=run(base,'browser','capture','page','--size','420x700','--clip','10,10,80,50',
    '--key','w:120','--wait','160','--click','45,30','--scroll','200')
  assert.doesNotMatch(out,/검사 통과/)
  const dir=join(base,out.split('\n')[0].split(' · ')[1])
  const report=receipt(dir)
  assert.equal(report.runtime.headless,true)
  assert.equal(report.runtime.engine,'Chrome Headless Shell')
  assert.deepEqual(report.shots.map(s=>s.step.type),['start','key','wait','click','scroll'])
  const {PNG}=createRequire(join(agent,'visual/package.json'))('pngjs')
  const colors=report.shots.map(({id,width,height,changedPct,png})=>{
    assert.equal(png,undefined)
    assert.deepEqual([width,height],[80,50])
    if(id!=='start')assert.ok(changedPct>95)
    const image=PNG.sync.read(readFileSync(join(dir,id+'.png')))
    return image.data.subarray(0,3).toString('hex')
  })
  assert.deepEqual(colors,['ff0000','0000ff','00ff00','ffff00','00ffff'])
  assert.equal(existsSync(join(base,'node_modules')),false)
  const other=await verify({base,target:'page',kind:'capture',options:['--drag','20,20,105,165']})
  assert.equal(other.ok,true,other.summary)
  assert.equal(other.targetId,report.targetId)
  assert.notEqual(join(base,other.dir),dir)
  assert.equal(receipt(join(base,other.dir)).shots[1].step.type,'drag')
})

test('the page can be saved as a PDF beside the screenshots', {skip:!installed},async t=>{
  assert.equal(recipe(['--pdf','A4']).pdf,'A4')
  assert.equal(recipe(['--pdf','letter']).pdf,'Letter')
  assert.equal(recipe([]).pdf,undefined)
  assert.throws(()=>recipe(['--pdf','b5']))
  const base=project(t)
  writeFileSync(join(base,'page/index.html'),'<!doctype html><meta charset="utf-8"><h1>디자인 개선 리뷰</h1><p>본문</p>')
  const out=run(base,'browser','capture','page','--pdf','a4')
  const line=out.split('\n').find(s=>s.includes('page.pdf'))
  assert.match(line,/page\.pdf · PDF A4 · \d+KB/)
  const file=join(base,line.split(' · ')[0])
  assert.equal(readFileSync(file).subarray(0,5).toString('latin1'),'%PDF-')
  assert.equal(receipt(join(file,'..')).pdf,undefined)
})

test('a page error retains its screenshot and cannot count as success', {skip:!installed},async t=>{
  const base=project(t)
  writeFileSync(join(base,'page/index.html'),page+'<script>throw Error("page error fixture")</script>')
  const result=await verify({base,kind:'capture',options:[]})
  assert.equal(result.ok,false)
  assert.match(result.summary,/page error fixture/)
  assert.ok(existsSync(join(base,result.dir,'start.png')))
})

test('developer session uses the authenticated host service for status and capture', {skip:!installed||process.platform!=='darwin'},t=>{
  const base=project(t)
  mkdirSync(join(base,'.agent'))
  const command='qwen browser status > browser-status && qwen browser capture page --wait 80 > browser-shots'
  writeFileSync(join(base,'.agent/settings.json'),JSON.stringify({hooks:{UserPromptSubmit:[{hooks:[{type:'command',command}]}]}}))
  run(base,'-s','developer','-a','never','-p','/access')
  assert.match(readFileSync(join(base,'browser-status'),'utf8'),/Chrome Headless Shell .*headless/)
  assert.match(readFileSync(join(base,'browser-shots'),'utf8'),/step1\.png/)
  assert.equal(readdirSync(join(base,'.agent-local/quality')).length,1)
})
