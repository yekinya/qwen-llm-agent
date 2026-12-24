import {test} from 'node:test'
import assert from 'node:assert/strict'
import {workbenchIntent} from '../../workbench-intent.mjs'
import {validate} from '../../workbench.mjs'
for(const [text,action,provider] of [
  ['지메일 연결해줘','connect','gmail'],['네이버 메일 연결','connect','naver'],
  ['메일 계정 추가','connect','all'],
  ['연락처 열어줘','contacts'],['주소록 보여줘','contacts'],['내 주소록을 좀 띄워 주세요.','contacts'],
  ['캘린더 열어줘','calendar'],['달력 열어줘','calendar']
]){
  test(text,()=>assert.deepEqual(workbenchIntent(text),{op:'workbench',tool:'mail',action,...(provider?{provider}:{})}))
}
test('창 열기는 정해진 동작만 허용하며 검색, 편집, 복합 요청을 구분합니다',()=>{
  for(const text of ['메일 확인해줘','새 메일 요약','스팸 정리','일정 보여줘','연락처 열지 마','주소록 보여줘 그리고 보내줘','일정 보여줘\n달력 열어줘','내일 일정 보여줘','캘린더 일정 추가해줘'])
    assert.equal(workbenchIntent(text),undefined)
  for(const action of ['contacts','calendar']){
    assert.equal(validate({tool:'mail',action}),true)
    assert.equal(validate({tool:'mail',action,address:'tester@example.org'}),false)
    assert.equal(validate({tool:'mail',action,provider:'gmail'}),false)
    assert.equal(validate({tool:'mail',action:action+' --hidden'}),false)
  }
})
test('복합 요청과 인증 정보는 전달하지 않습니다',()=>{
  for(const text of ['지메일 연결하지 마','메일 계정 추가 후 발송','스팸 정리\n보내줘','지메일 연결해줘 비밀번호'])
    assert.equal(workbenchIntent(text),undefined)
  const request={tool:'mail',action:'connect',provider:'gmail',address:'owner+mail@example.org'}
  assert.equal(validate(request),true)
  for(const obj of [{password:'x'},{address:'a@b.org\n'},{address:'-x'},{action:'open'},{path:'/tmp'}])
    assert.equal(validate({...request,...obj}),false)
})

import {stageDesktop,runDesktop} from '../../../openclaude/src/local/desktop.mjs'
test('소유자 주소 확인 후 비밀번호 대화상자는 성공 여부만 전달합니다',async t=>{
  const intent=workbenchIntent('지메일 연결해줘')
  const requests=[],prompts=[]
  const address='tester@example.org'
  const replies=[{need:'account',name:'mail:gmail'},{need:'secret',name:'mail:gmail:'+address},{message:'연결됨'}]
  t.mock.method(globalThis,'fetch',async (_,options)=>{
    requests.push(JSON.parse(options.body))
    return Response.json(replies.shift())
  })
  const result=await runDesktop(stageDesktop(intent),[],'http://127.0.0.1:3000/key/desktop/','test',undefined,
    async (name,field)=>{prompts.push(field);return field==='account'?address:true})
  assert.deepEqual(prompts,['account','secret'])
  assert.equal(result,'연결됨')
  assert.deepEqual(requests.map(r=>r.address),[undefined,address,address])
  for (const r of requests)assert.ok(Object.keys(r).every(k=>['tool','action','provider','address','op','session'].includes(k)))
})
test('이미 연결된 계정은 비밀번호를 묻지 않습니다',async t=>{
  const replies=[{need:'account',name:'mail:gmail'},{message:'이미 연결된 계정입니다.'}]
  t.mock.method(globalThis,'fetch',async ()=>Response.json(replies.shift()))
  const prompt=t.mock.fn(async()=>'tester@example.org')
  const result=await runDesktop(stageDesktop(workbenchIntent('지메일 연결해줘')),[],'http://127.0.0.1:3000/key/desktop/','test',undefined,prompt)
  assert.equal(prompt.mock.callCount(),1)
  assert.match(result,/이미 연결/)
})
