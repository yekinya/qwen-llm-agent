import {gateway} from '../../model/gateway/client.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {existsSync} from 'node:fs'
import {protect, mask, maskMessages, risk, ownerBrowse, ownerAnswers} from '../../openclaude/src/local/privacy.mjs'
import {launch} from '../../visual/runtime.mjs'
import {readAccount,checkedUrl,publicRead} from '../../visual/reader.mjs'

test('mask owner input at entry, not on a best-effort model response', async t=>{
  let sent
  const host = createServer(async(req,res)=>{
    let raw=''
    for await(const b of req)raw+=b
    sent=JSON.parse(raw)
    res.end(JSON.stringify(sent.map(([type])=>'[private:'+type+':p1234567890abcdef]')))
  }).listen(0,'127.0.0.1')
  t.after(()=>host.close())
  await once(host,'listening')
  const endpoint='http://127.0.0.1:'+host.address().port+'/key/seal/'
  const text='아이디: demo@example.org 비밀번호는 "바다 99!" 전화 010-3210-1234 {{private:기타 정보}}'
  const safe=await protect(text,endpoint)
  assert.deepEqual(sent.map(([k])=>k),['email','password','phone','private'])
  assert.equal(sent[1][1],'바다 99!')
  assert.equal(await protect(safe,endpoint),safe)
  assert.doesNotMatch(safe,/demo|바다|3210|기타 정보/)
  assert.match(await protect(text,'offline'),/:unsaved\]/)
  assert.doesNotMatch(await protect(text,'offline'),/demo|바다|3210|기타 정보/)
  assert.equal(mask('git status'), 'git status')
  const ref = '비밀번호: [private:password:p0011223344556677]'
  assert.equal(mask(ref),ref)
  assert.doesNotMatch(mask('password dummytext'), /dummytext/)
  assert.equal(mask('{{private:임의 문구}}'),'[private:private:masked]')
  assert.equal(await protect('인증번호 654321',endpoint),'인증번호 [private:otp:masked]')
  assert.equal(risk(safe),2)
  assert.equal(risk('테스트 실행'),0)
  assert.equal(risk('웹 검색'),1)
  assert.equal(risk('로그인해서 결제해 줘'),3)
  assert.match(await ownerBrowse('/browse news 결제해줘'),/^L3/)
  assert.match(await ownerBrowse('/browse another','', 'news'),/^L2/)
})

test('owner permission answers are protected before persisting decisions and notes', async()=>{
  const original=process.env.QWEN4_WORKSPACE
  process.env.QWEN4_WORKSPACE='/test'
  try {
    const answers=await ownerAnswers([{question:'비밀번호 변경',options:[{label:'취소'}]}],{
      '비밀번호 변경':'취소', '패스워드':'somepass', '메모':'user@example.org', '인증 번호':'654321'})
    assert.equal(answers['비밀번호 변경'],'취소')
    assert.equal(answers['인증 번호'],'[private:otp:masked]')
    assert.doesNotMatch(JSON.stringify(answers),/somepass|user@example.org/)
  } finally {
    if (original===undefined) delete process.env.QWEN4_WORKSPACE
    else process.env.QWEN4_WORKSPACE=original
  }
})

test('final provider boundary masks text/tool arguments without decoding images',()=>{
  const messages=maskMessages([{role:'user',content:[{type:'text',text:'mydemo@site.org'},
    {type:'image_url',image_url:{url:'data:image/png;base64,binary'}}]},
    {role:'assistant',tool_calls:[{function:{arguments:JSON.stringify({query:'Bearer NOTAREALCODE',account:{password:'dummytext'}})}}]},
    {role:'tool',content:'api_key=fake-secret-example'}])
  assert.doesNotMatch(JSON.stringify(messages), /mydemo@|NOTAREALCODE|fake-secret-example|dummytext/)
  assert.ok(JSON.parse(messages[1].tool_calls[0].function.arguments).query.includes('private:token'))
  assert.equal(messages[0].content[1].image_url.url,'data:image/png;base64,binary')
})

test('owner requests use a one-alias broker and a separate tool-free local summary',async t=>{
  const endpoint='http://127.0.0.1:33000/example/account/'
  const calls=[]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const body=JSON.parse(options.body)
    calls.push({url,body})
    return Response.json({source:'https://example.org/text',text:'본문'})
  })
  t.mock.method(gateway(),'generate',async(body,{delta})=>{
    calls.push({body})
    delta({kind:'text',value:'요약 mydemo@site.org'})
    return {stop:'stop',usage:{}}
  })
  assert.match(await ownerBrowse('/browse news 메일을 보내줘',endpoint,'news'),/^L3/)
  assert.match(await ownerBrowse('/browse other',endpoint,'news'),/^L2/)
  assert.deepEqual(calls,[])
  const output=await ownerBrowse('/browse news 기사 요약',endpoint,'news')
  assert.equal(calls.length,2)
  assert.deepEqual(calls[0],{url:endpoint,body:{name:'news'}})
  assert.equal(calls[1].body.role,'helper')
  assert.equal(calls[1].body.tools,undefined)
  assert.equal(calls[1].body.messages.length,2)
  assert.doesNotMatch(JSON.stringify(calls[1].body),/example.org/)
  assert.doesNotMatch(output,/mydemo/)
  assert.match(output,/요약/)
})

test('deny private addresses, userinfo and personal searches before launching',async()=>{
  for (const raw of ['http://example.org','https://me:test@x.example/','https://localhost','https://127.1',
      'https://[::1]','https://169.254.169.254','https://10.0.0.3','https://example.com:1234'])
    assert.throws(()=>checkedUrl(raw))
  for(const query of ['abc@example.org','010-2222-3333','[private:token:masked]'])
    await assert.rejects(publicRead('search',query))
})

test('headless account reader confines a real form POST to a single approved path, fails closed on challenges', {
  skip:!existsSync(new URL('../../visual/.cache', import.meta.url)),timeout:40000,
},async t=>{
  const {browser}=await launch()
  t.after(()=>browser.close())
  const origin='https://reader.example.org'
  const account={login:origin+'/start',post:origin+'/auth',target:origin+'/article',
    selector:'#logged-in',user:'testuser',password:'demo-test-credential'}
  const form='<form action="/auth" method="post"><input name="user"><input name="pw" type="password"><button>Login</button></form>'
  const article='<div id="logged-in">Yes</div><article>Hello testuser demo-test-credential<br>기사 내용</article>'
  const response=(body,status=200,location)=>({status:()=>status,headers:()=>({'content-type':'text/html',location}),body:()=>Buffer.from(body)})
  const requests=[]
  let login=form,redirect='/ok'
  const transport=async route=>{
    const req=route.request()
    requests.push(req.url())
    if(req.method()==='POST') {
      assert.equal(new URLSearchParams(req.postData()).get('pw'),account.password)
      return response('',302,redirect)
    }
    return response(req.url()===account.login?login:article)
  }
  const result=await readAccount(browser,account,transport)
  assert.deepEqual(requests,[account.login,account.post,account.target])
  assert.equal(result.source,account.target)
  assert.match(result.text,/기사 내용/)
  assert.doesNotMatch(JSON.stringify(result),/testuser|demo-test-credential/)
  for(login of [form.replace('/auth','https://other.example/'),form.replace('post','get'),form+'<input name="otp">']){
    requests.length=0
    await assert.rejects(readAccount(browser,account,transport))
    assert.deepEqual(requests,[account.login])
  }
  login=form
  redirect='https://other.example/'
  requests.length=0
  await assert.rejects(readAccount(browser,account,transport))
  assert.deepEqual(requests,[account.login,account.post])
  assert.equal(browser.contexts().length,0)
})
test('phone numbers stay masked; epoch seconds and numeric constants in code do not',()=>{
  for(const phone of ['010-1234-5678','01012345678','+82 10-1234-5678','+821012345678','011 234 5678','10-1234-5678','+1 415 555 0100'])
    assert.equal(mask('연락처 '+phone),'연락처 [private:phone:masked]',phone)
  for(const code of ['s = (s * 1103515245 + 12345) & 0x7fffffff','const createdAt = 1765432100','id: 1797165604'])
    assert.equal(mask(code),code)
})

test('a reference to a stored login is shown to the model as written, while real secrets stay masked',async()=>{
  const {mask}=await import('../../openclaude/src/local/privacy.mjs')
  for(const text of ['{"fill":"label=아이디","value":"secret:admin.user"}','"value":"secret:별칭.user", "value":"secret:별칭.password"로 참조한다',
      'refer to a stored login as secret:alias.user and secret:alias.password.'])
    assert.equal(mask(text),text)
  for(const text of ['secret: hunter2abc','client_secret=abcd1234','secret:admin.userdata9','secret:admin.password.real-value','my_secret:admin.user'])
    assert.match(mask(text),/\[private:token:masked\]/,text)
  // The manual and the session instructions reach the model with the syntax intact.
  const {readFileSync}=await import('node:fs')
  for(const file of ['defaults/manuals/quality/references/browser-flow.md','core/launch.mjs','visual/browser.mjs']){
    const lines=readFileSync(new URL('../../'+file,import.meta.url),'utf8').split('\n').filter(line=>line.includes('secret:'))
    assert.ok(lines.length,file)
    for(const line of lines)assert.ok(!mask(line).includes('secret:[private'),file+' · '+line.slice(0,80))
  }
})

test('a sentence about a password is not a password, and what the harness prints stays readable',async()=>{
  const {mask}=await import('../../openclaude/src/local/privacy.mjs')
  const {execFileSync}=await import('node:child_process')
  const {readFileSync,readdirSync}=await import('node:fs')
  // The owner's own words and the tool's own results: masking the next word hid the instruction and the reason.
  for(const text of ['아이디/비번은 미리 입력해두고','사이트 로그인 실패 · shop.example.com · 아이디 또는 비밀번호가 거절되었습니다','비밀번호가 틀립니다',
    '아이디와 비밀번호가 입력되어 있습니다','비밀번호가 맞는지 확인해줘','암호가 걸린 키','password is required','the password field is empty',
    '오너가 대화에서 비밀번호를 알려주면 `[private:password:p…]` 참조로 보인다'])assert.equal(mask(text),text,text)
  // A value is still a value.
  for(const [text,kept] of [['비밀번호는 abc123!','비밀번호는 '],['비번은 qwer1234 이야','비번은 '],['password is hunter2','password is '],
    ['비밀번호: Tr0ub4dor&3','비밀번호: '],['비밀번호: 미입력','비밀번호: '],['pwd=letmein','pwd='],['비밀번호는 "사과나무"','비밀번호는 ']])
    assert.equal(mask(text).startsWith(kept+'[private:password:masked]'),true,text)
  const agent=new URL('../..',import.meta.url).pathname
  const folder=agent+'defaults/manuals/quality/references/'
  for(const file of readdirSync(folder).filter(f=>f.endsWith('.md'))){const text=readFileSync(folder+file,'utf8');assert.equal(mask(text),text,file)}
  for(const cli of ['visual/browser.mjs','tools/access/cli.mjs']){const text=execFileSync(process.execPath,[agent+cli,'--help'],{encoding:'utf8'});assert.equal(mask(text),text,cli)}
})

test('repository addresses are not taken for email addresses',async()=>{
  const {mask}=await import('../../openclaude/src/local/privacy.mjs')
  assert.equal(mask('git ls-remote git@github.com:yekinya/blog.git'),'git ls-remote git@github.com:yekinya/blog.git')
  assert.equal(mask('git clone ssh://git@github.com/owner/repo.git'),'git clone ssh://git@github.com/owner/repo.git')
  assert.equal(mask('메일은 kim@example.com 이고'),'메일은 [private:email:masked] 이고')
  assert.equal(mask('연락처 kim@example.com: 내일'),'연락처 [private:email:masked]: 내일')
})
