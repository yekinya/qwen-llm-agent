import {test} from 'node:test'
import assert from 'node:assert/strict'
import {providers,searchSources,searchTarget,errorCode,explanation} from '../../visual/search.mjs'
import {desktopIntent} from '../../openclaude/src/local/desktop.mjs'
import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'

function fixture(){
  const calls=[]
  const make=(id,config={},succeeds=true)=>({id,enabled:true,config:{url:'https://'+id+'.example.org/search',param:'q',...config},
    load:async()=>({default:async({query,interactive})=>{
      calls.push({id,query,interactive})
      return {code:'challenge',rows:succeeds?[{title:'확인한 제목',url:'https://example.org/news'}]:[]}
    }})})
  return {calls,make}
}

test('headless search uses the requested source, limits alternatives, keeps direct queries private',async()=>{
  const {calls,make}=fixture()
  const first=make('first',{prefer:'[가-힣]',match:'첫번째'},false)
  const second=make('second',{match:'두번째'})
  const third=make('third')
  const list=[second,first,third]
  const result=await searchSources('후기',list)
  assert.equal(result.source,'https://second.example.org')
  assert.match(result.text,/확인한 제목/)
  assert.deepEqual(calls.map(x=>x.id),['first','second'])
  calls.length=0
  await assert.rejects(searchSources('첫번째에서 후기',list),e=>errorCode(e)==='challenge')
  assert.deepEqual(calls,[{id:'first',query:'후기',interactive:false}])
  first.enabled=false
  await assert.rejects(searchSources('첫번째 후기',list),e=>errorCode(e)==='disabled')
  await assert.rejects(searchSources('첫번째 두번째 후기',list),e=>errorCode(e)==='multiple')
  assert.equal(calls.length,1)
  calls.length=0
  await assert.rejects(searchSources('test',[make('one',{},false),make('two',{},false),third]))
  assert.equal(calls.length,2)
})

test('only exact provider URLs and safe decoded search terms can launch a live browser',async()=>{
  const {calls,make}=fixture()
  const list=[make('test')]
  const target=s=>searchTarget(new URL(s),list)
  const base='https://test.example.org/search?q='
  for(const invalid of [base+'topic&q=other',base+'topic&url=foo','https://test.example.org/other?q=abc',
    'https://test.example.org.evil.example.org/search?q=hi'])assert.equal(target(invalid),undefined)
  for(const value of ['user@sample.org','[private:secret:masked]','https://example.org','계정 로그인','']){
    const t=target(base+encodeURIComponent(value))
    await assert.rejects(searchSources(t.input,list,undefined,t.provider))
  }
  assert.equal(calls.length,0)
  const t=target(base+encodeURIComponent('허브 후기'))
  await searchSources(t.input,list,undefined,t.provider)
  assert.equal(calls[0].query,'허브 후기')
})

test('a public reader failure contains only a safe code, not a command, URL or HTTP 422',()=>{
  const p=spawnSync(process.execPath,['visual/read-worker.mjs'],{cwd:new URL('../../',import.meta.url),
    input:JSON.stringify({kind:'read',input:'https://127.0.0.1/test?secret=do-not-log'}),encoding:'utf8'})
  assert.equal(p.status,0)
  assert.deepEqual(JSON.parse(p.stdout),{failure:'denied'})
  assert.equal(p.stderr,'')
  assert.doesNotMatch(explanation('unavailable'),/422|권한/)
})

test('bundled public sites and desktop routing remain optional',t=>{
  const list=providers()
  if(!['naver-web','youtube','google-search'].every(id=>list.some(x=>x.id===id)))return t.skip('optional sources')
  const plugs=list.map(p=>{
    const spec=JSON.parse(readFileSync(new URL('../../addons/'+p.id+'/plugin.json',import.meta.url)))
    return {...spec,match:new RegExp(spec.trigger,'i')}
  })
  assert.equal(desktopIntent('유튜브에서 허브 후기 검색해줘',plugs).selector,'youtube')
  assert.equal(desktopIntent('구글에서 허브 후기 찾아봐',plugs).selector,'google-search')
  assert.equal(desktopIntent('구글에서 허브 후기를 찾아봐. 유투브에서도',plugs),undefined)
  assert.equal(searchTarget(new URL('https://www.youtube.com/results?search_query=hello'),list).provider.id,'youtube')
  assert.equal(providers([]).some(p=>p.enabled),false)
})
