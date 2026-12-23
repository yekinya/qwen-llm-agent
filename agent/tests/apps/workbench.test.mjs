import {test} from 'node:test'
import assert from 'node:assert/strict'
import {workbenchIntent} from '../../plugins/workbench-intent.mjs'
import {host,validate} from '../../plugins/workbench.mjs'
import {protect} from '../../openclaude/src/local/privacy.mjs'
import {runDesktop} from '../../openclaude/src/local/desktop.mjs'

test('owner phrases generate only scoped review and scanning requests',async t=>{
  const cases=[
    ['내 구글메일연결해줘.', 'mail','connect','gmail'],
    ['네이버 메일 연결해 주세요','mail','connect','naver'],
    ['카카오메일을 연동해 줘','mail','connect','kakao'],
    ['내 다음 메일 계정을 연결해줘','mail','connect','daum'],
    ['메일 열어줘','mail','open'],
    ['연락처 열어줘','mail','contacts'],
    ['주소록 보여줘','mail','contacts'],
    ['캘린더 열어줘','mail','calendar'],
    ['달력 열어줘','mail','calendar'],
    ['내 피씨의 디스크 분석좀 해줘.','disk','scan'],
    ['내 피씨의 디스크 분석좀 해줘. 쓸데없는 파일이 얼마나 있는지, 용량을 많이 차지하는 것도 찾아줘\nhtml로 예쁘게 표현해봐','disk','scan'],
    ['디스크 분석해줘. HTML로 예쁘게 표현해줘','disk','scan'],
    ['유니티 리소스 백업해줘','disk','backup'],
    ['캐시 파일 정리해줘','disk','review']
  ]
  const before={...process.env}
  Object.assign(process.env,{QWEN4_WORKSPACE:process.cwd(),QWEN4_WORKBENCH:'1'})
  t.after(()=>{process.env=before})
  let sent
  t.mock.method(globalThis,'fetch',async(_,options)=>{
    sent=JSON.parse(options.body)
    return Response.json({message:'전달 확인'})
  })
  for(const [phrase,tool,action,provider] of cases){
    const op={tool,action,...(provider?{provider}:{})}
    assert.deepEqual(workbenchIntent(phrase),{op:'workbench',...op})
    const ticket=await protect(phrase)
    assert.equal(await runDesktop(ticket,[],'http://127.0.0.1:3000/key/desktop/','test'),'전달 확인')
    assert.deepEqual(sent,{...op,op:'workbench',session:'test'})
    assert.equal(validate(op),true)
  }
})

test('창 요청만 허브로 보내고 메일 판단과 일정 조회는 메인에 맡긴다',async()=>{
  for(const [action,view] of [['open','mail'],['contacts','contacts'],['calendar','calendar']]){
    const requests=[]
    const response=await host({tool:'mail',action},undefined,false,async req=>requests.push(req))
    assert.match(response.message,/창 열기/)
    assert.deepEqual(requests,[{op:'window_show',args:{view}}])
  }
  for(const text of ['메일내용을 요약해줘.','새 메일 확인해줘','스팸 메일좀 제거해줘','스팸메일 삭제해줘','일정 보여줘'])
    assert.equal(workbenchIntent(text),undefined)
  for(const action of ['summary','spam'])assert.equal(validate({tool:'mail',action}),false)
})

test('examples and free-form or destructive payloads do not trigger actions',()=>{
  for(const s of ['지메일 연결하지마','메일을 요약해줘 그리고 보내줘','메일내용을 요약해줘\n캐시 삭제해줘','스팸 전부 삭제','/life connect google-mail','내 디스크의 파일 지워줘','네이버메일 연결해줘 비밀번호: unsafe'])
    assert.equal(workbenchIntent(s),undefined)
  for(const data of [{tool:'disk',action:'review',confirmed:true},{tool:'disk',action:'review',path:'/tmp'},
    {tool:'mail',action:'connect',provider:';rm'},{tool:'mail',action:'send'}, {tool:'mail',action:'setup'},
    {tool:'disk',action:'delete'},{tool:'__proto__',action:'review'},null])
    assert.equal(validate(data),false)
})
