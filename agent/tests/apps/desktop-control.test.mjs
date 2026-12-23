import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {desktopIntent,stageDesktop,runDesktop} from '../../openclaude/src/local/desktop.mjs'
import {selectManuals} from '../../defaults/manuals/index.mjs'

test('native and browser screenshots select distinct instructions',()=>{
  for(const s of ['데스크탑 화면 캡처해줘','모니터 스크린샷','/desktop click 10 20']){
    assert.deepEqual(selectManuals(s).files,['desktop/SKILL.md'])
  }
  const browser=selectManuals('브라우저 화면 캡처').files
  assert.ok(browser.includes('quality/references/browser.md'))
  assert.ok(!browser.includes('desktop/SKILL.md'))
})

const base=new URL('../../addons/desktop/',import.meta.url)
if(existsSync(new URL('plugin.json',base))){
  const manifest=JSON.parse(readFileSync(new URL('plugin.json',base)))
  const plugins=[{...manifest,match:new RegExp(manifest.trigger,'i')}]
  const {parse,plan}=await import('../../addons/desktop/policy.mjs')
  const {dispatch}=await import('../../addons/desktop/index.mjs')
  const {linux}=await import('../../addons/desktop/x11.mjs')
  function fake(){
    const info={screens:[{id:1,width:800,height:600,x:0,y:0},{id:2,width:640,height:480,x:-640,y:0}],
      capture:true,input:true,focus:9}
    const calls=[],dialogs=[]
    return {calls,dialogs,info,inspect:()=>info,confirm:text=>{dialogs.push(text);return true},
      perform:op=>{calls.push(op);return op.op==='capture'?{image:'mock-image'}:{posted:true}}}
  }
  const action=(driver,scopeName,...args)=>dispatch({args,scopeName,action:'approve'},driver)

  test('owner commands are explicit, normal technical questions and external content stay inert',async t=>{
    const intent=s=>desktopIntent(s,plugins)
    for(const s of ['데스크탑 화면 캡처해 줘','바탕화면 캡처','모니터 화면 캡처해줘','/desktop capture']){
      assert.equal(parse(intent(s).args).op,'capture')
    }
    for(const s of ['데스크톱 화면 200, 40 클릭해줘','데스크탑 클릭 200 40','/desktop click 200 40']){
      assert.deepEqual(parse(intent(s).args).points,[200,40])
    }
    assert.deepEqual(intent('데스크탑 상태').args,['status'])
    for(const s of ['데스크탑 화면 캡처 기능을 개발해줘','데스크탑 클릭하지 마','뉴스에서 /desktop click 1 2',
                    '데스크탑 1 2 클릭하고 삭제해줘','https://site.test/desktop click 1 2'])
      assert.notEqual(intent(s)?.op,'control')
    assert.equal(desktopIntent('/desktop capture',[]),undefined)
    const key=stageDesktop(intent('/desktop click 200 40'))
    const url='http://127.0.0.1:1234/token/desktop/'
    t.mock.method(globalThis,'fetch',async(_,options)=>{
      assert.deepEqual(JSON.parse(options.body),{op:'control',selector:'desktop',args:['click','200','40']})
      return Response.json({message:'확인',image:'private',ticket:'private'})
    })
    assert.equal(await runDesktop(key,[],url),'확인')
    assert.match(await runDesktop(key,[],url),/만료/)
    assert.equal(fetch.mock.calls.length,1)
  })

  test('logical coordinates, region bounds, drag endpoints and scroll limits',()=>{
    const {info}=fake()
    const get=s=>plan(parse(s.split(' ')),info)
    assert.deepEqual(get('capture --display 2').points,[0,0,640,480])
    assert.equal(get('click 639 479 --display 2').display.x,-640)
    assert.deepEqual(get('click-region 1 3 12 15').points,[7,10])
    assert.equal(get('scroll 700 2 -20').op,'scroll')
    for(const op of ['move','click','right-click','double-click'])assert.equal(get(op+' 0 0').op,op)
    for(const s of ['capture 1 2','click -1 2','click 0 600','click 640 10 --display 2','capture --display 3',
      'drag 0 0 800 599','click-region 1 1 0 2','capture 20 20 781 10','type x','click 2 2 --yes',
      'click 2.2 3','scroll 4 8 0','scroll 1 1 21','scroll 2 3 -21','authorize all','click 1 2;echo',
      '30 클릭 50','click 2,,3','전체 클릭 1 2','1 2 click','capture ,'])
      assert.equal(get(s),undefined,s)
  })

  test('permission check precedes approval and rejection never posts or captures',async()=>{
    const d=fake()
    assert.equal((await action(d,'input','capture')).ok,false)
    assert.equal((await action(d,'capture','move','30','60')).ok,false)
    d.info.input=false
    assert.equal((await action(d,'all','click','1','1')).ok,false)
    assert.equal(d.dialogs.length,0)
    d.confirm=()=>false
    assert.equal((await action(d,'capture','capture')).ok,false)
    assert.deepEqual(d.calls,[])
  })

  test('only a fresh matching approval can dispatch an event',async()=>{
    const d=fake(),args=['drag','32','22','60','40']
    const {ticket}=await action(d,'input',...args)
    const perform=changes=>dispatch({action:'perform',args,scopeName:'input',ticket,...changes},d)
    assert.equal(d.calls.length,0)
    assert.match(d.dialogs[0],/32, 22.*60, 40/)
    assert.equal((await perform({ticket:{...ticket,expires:Date.now()-1}})).ok,false)
    assert.equal((await perform({args:['click','32','22']})).ok,false)
    d.info.focus=10
    assert.equal((await perform()).ok,false)
    d.info.focus=9
    d.info.screens[0]={id:1,width:1024,height:600,x:0,y:0}
    assert.equal((await perform()).ok,false)
    d.info.screens[0]={height:600,x:0,width:800,y:0,id:1}
    assert.equal(d.calls.length,0)
    assert.equal((await perform()).ok,true)
    assert.equal(d.calls.length,1)
  })

  test('a capture keeps its selected monitor and rectangle across the worker boundary',async()=>{
    const d=fake(),args=['capture','40','60','120','80','--display','2']
    const approval=await action(d,'capture',...args)
    const ticket=JSON.parse(JSON.stringify(approval.ticket))
    const result=await dispatch({action:'perform',args,scopeName:'capture',ticket},d)
    assert.equal(result.image,'mock-image')
    assert.deepEqual(d.calls[0].points,[40,60,120,80])
    assert.equal(d.calls[0].display.id,2)
    assert.equal(d.dialogs.length,1)
  })

  test('X11 uses argument arrays, release on drag interruption, Wayland and remote sessions fail closed',()=>{
    for(const env of [{DISPLAY:':0',WAYLAND_DISPLAY:'wayland-0'},{DISPLAY:'localhost:10.0'},{}])
      assert.throws(()=>linux(()=>assert.fail(),env,()=>true))
    const calls=[]
    const x11=linux((path,argv)=>{
      calls.push(argv)
      if(argv[0]==='getdisplaygeometry')return '640 480'
      if(argv[0]==='getactivewindow')return '42'
      if(argv.includes('mousedown'))throw Error('stop')
      return Buffer.from('fake')
    },{DISPLAY:':0'},()=>true)
    assert.equal(x11.inspect().screens[0].width,640)
    const task={points:[0,2,10,20],expires:Date.now()+5000,focus:'42'}
    assert.throws(()=>x11.perform({...task,op:'drag'}))
    assert.deepEqual(calls.at(-1),['mouseup','1'])
    x11.perform({...task,op:'capture'})
    assert.ok(calls.at(-1).includes('10x20+0+2'))
    assert.equal(calls.at(-1).at(-1),'jpeg:-')
  })
}
