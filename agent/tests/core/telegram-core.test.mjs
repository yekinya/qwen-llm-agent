import assert from 'node:assert/strict'
import test from 'node:test'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {TelegramCore,serveCore} from '../../messenger/telegram-core.mjs'
import {TelegramClient,projectInfo} from '../../messenger/telegram-client.mjs'
import {MessengerSession} from '../../messenger/session.mjs'
import {serveBridge} from '../../messenger/gateway.mjs'

const token = id=>id+':'+ 'x'.repeat(30)
async function fixture(t,legacy=null) {
  const root=mkdtempSync('/tmp/qw-tg-')
  const path=join(root,'core.sock')
  const vault=new Map(), runs=[],clients=[]
  const deps={
    legacyToken:async()=>legacy,
    identify:async t=>({id:Number(t.split(':')[0]),username:'qwen_'+t.split(':')[0]+'_bot'}),
    save:async t=>vault.set(t.split(':')[0],t),
    acquire:async (_,id)=>{
      let release
      const exited=new Promise(done=>{release=done})
      return {keys:{TELEGRAM_BOT_TOKEN:vault.get(id)},exited,release}
    },
    run:async (_p,_e,room,status,signal)=>{
      runs.push({room,signal})
      status('연결됨')
      await once(signal,'abort')
    }
  }
  const core=new TelegramCore(root,deps)
  const server=serveCore(core,path,10000)
  await once(server,'listening')
  t.after(async()=>{
    for (const c of clients) {c.bridge.server.close();c.bridge.server.closeAllConnections();c.client.close()}
    await new Promise(resolve=>server.close(resolve))
    rmSync(root,{recursive:true,force:true})
  })
  async function attach(name){
    const folder=join(root,name)
    mkdirSync(folder,{recursive:true})
    const client=new TelegramClient(projectInfo(folder),path,()=>assert.fail())
    const bridge=await serveBridge(new MessengerSession(['slack','telegram']),new Map(),()=>{},()=>{},client)
    const c={client,bridge,session:randomUUID()}
    clients.push(c)
    c.rpc=async (op,data={})=>{
      const res=await fetch('http://127.0.0.1:'+bridge.port+'/'+op,{method:'POST',
        headers:{authorization:'Bearer '+bridge.key},body:JSON.stringify({session:c.session,...data})})
      assert.equal(res.status,200)
      return res.json()
    }
    c.manage=(action,token)=>c.rpc('manage',{action,token,platform:'telegram'})
    c.control=(args,action='subscribe')=>c.rpc('control',{action,args})
    c.next=()=>c.rpc('poll',{idle:true})
    await c.next()
    return c
  }
  let n=0
  const replies=[]
  const send=async (text,overrides={},id='101')=>{
    const before=replies.length
    await core.rooms.get(id).receive({id:String(++n),platform:'telegram',sender:'1',room:'1',text,
      reply:async (text,k)=>replies.push({text,k}),...overrides})
    return replies[before]
  }
  const pair=async (c,id='101')=>{
    const code=(await send('subscribe',{},id)).text.split(' ').at(-1)
    assert.match(await c.control('telegram '+code),/구독 완료/)
    return code
  }
  return {root,path,attach,pair,send,runs,core,vault,replies,deps}
}

test('two real HTTP gateways share one Unix core, migrate legacy and append bots without saving secrets in metadata',async t=>{
  const {root,path,attach,core,vault,runs,deps}=await fixture(t,token(101))
  const a=await attach('one'),b=await attach('two')
  assert.equal(statSync(path).mode&0o777,0o600)
  assert.equal((await a.manage('list')).bots[0].username,'qwen_101_bot')
  assert.equal(vault.size,1)
  await Promise.all([a.manage('select','101'),b.manage('select','@qwen_101_bot')])
  assert.equal(runs.length,1)
  assert.equal(core.rooms.get('101').projects.size,2)
  assert.match(await b.manage('token','bad'),/형식/)
  await b.manage('token',token(102))
  assert.equal(core.rooms.size,2)
  assert.equal((await a.manage('list')).bots.length,2)
  assert.equal((await b.manage('list')).selected,'102')
  const fresh=new TelegramCore(root,deps)
  assert.equal(fresh.db.bots.length,2)
  assert.equal(fresh.db.bindings[a.client.project.key].id,'101')
  assert.equal(statSync(fresh.file).mode&0o777,0o600)
  assert.ok(!readFileSync(fresh.file,'utf8').includes('xxxx'))
  await b.manage('disconnect')
  assert.ok(!runs[0].signal.aborted && runs[1].signal.aborted)
  assert.equal((await a.manage('list')).bots.length,2)
})

test('approved projects both evaluate the broadcast, only one queues and responds, ambiguity uses single-use phone buttons', async t=>{
  const {attach,pair,send,runs,core,replies}=await fixture(t)
  const a=await attach('example-site'),b=await attach('qwen4')
  await a.manage('token',token(101))
  await b.manage('select','101')
  const first=await pair(a)
  assert.match(await b.control('telegram '+first),/확인하세요/)
  const second=(await send('subscribe')).text.split(' ').at(-1)
  assert.match(await b.control(second,'approve-code'),/구독 완료/)
  assert.equal(runs.length,1)
  assert.match(await b.control('status'),/qwen_101_bot.*구독 중/)
  assert.equal(await send('/projects',{sender:'2'}),undefined)
  assert.match((await send('/projects')).text,/example-site.*\n.*qwen4/)
  const reviews=[...core.rooms.get('101').projects].map(p=>t.mock.method(p,'evaluate'))
  await a.manage('keywords','피클, PICKLE')
  await send('피클의 레이아웃 고쳐줘',{id:'evt'})
  await send('피클의 레이아웃 고쳐줘',{id:'evt'})
  assert.deepEqual(reviews.map(r=>r.mock.callCount()),[1,1])
  const job=await a.next()
  assert.equal(job.text,'피클의 레이아웃 고쳐줘')
  assert.equal(await b.next(),null)
  assert.equal(await b.rpc('finish',{id:job.id,text:'wrong'}),null)
  await a.rpc('finish',{id:job.id,text:'완료했습니다'})
  assert.match(replies.at(-1).text,/^\[example-site#.*완료했습니다/)
  assert.equal(await a.next(),null)
  await send('[qwen4] 피클 관련 도구 변경')
  assert.equal((await b.next()).text,'피클 관련 도구 변경')
  assert.equal(await a.next(),null)
  const ask=await send('테스트해줘')
  assert.match(ask.text,/어느 프로젝트/)
  assert.equal(await a.next(),null)
  const button=ask.k.keyboard[0][0].text
  await send(button,{room:'other'})
  assert.equal(await a.next(),null)
  await send(button)
  assert.equal((await a.next()).text,'테스트해줘')
  assert.match((await send(button)).text,/만료/)
  assert.match((await send('[unknown] 수정')).text,/연결되어 있지/)
})

test('controls stay with their job, reload keeps grants, session switch, close and token rotation isolate projects',async t=>{
  const {attach,pair,send,runs,core}=await fixture(t)
  const a=await attach('alpha'),b=await attach('beta')
  await a.manage('token',token(101))
  await b.manage('select','101')
  await pair(a); await pair(b)
  await send('alpha에서 테스트')
  const job=await a.next()
  const questionId=randomUUID()
  const data={id:job.id,questionId}
  assert.deepEqual(await a.rpc('question',{...data,question:{question:'설치?',options:[{label:'예'},{label:'아니오'}]}}),{answer:null})
  const p=[...core.rooms.get('101').projects][0]
  await send('/선택 '+p.jobs.get(job.id).question.code+' 2')
  assert.deepEqual(await a.rpc('question',data),{answer:'아니오'})
  assert.equal(await b.next(),null)
  assert.match(await b.manage('reload'),/구독 중/)
  assert.match(await a.control('status'),/구독 중/)
  a.session=randomUUID()
  assert.equal(await a.next(),null)
  assert.match(await a.control('status'),/미구독/)
  await a.manage('disconnect')
  assert.equal(core.rooms.get('101').projects.size,1)
  assert.equal(runs.at(-1).signal.aborted,false)
  await send('계속')
  assert.equal((await b.next()).text,'계속')
  await a.manage('token',token(101)+'z')
  assert.match(await b.control('status'),/미구독/)
  assert.equal(await b.next(),null)
  assert.equal((await b.manage('list')).bots.length,1)
})

test('built CLI shows and selects a shared bot with keyboard',{skip:process.platform!=='darwin',timeout:30000},async t=>{
  const {root,attach,core}=await fixture(t,token(101))
  const c=await attach('cli')
  const binary=fileURLToPath(new URL("../../bin/qwen",import.meta.url))
  const term=spawn('/usr/bin/python3',['-IB','-c',
    'import pty,sys; pty.spawn(sys.argv[1:])',binary,'--mcp-port',String(c.bridge.port)],
    {cwd:join(root,'cli'),env:{...process.env,TERM:'xterm-256color',LANG:'en_US.UTF-8',
      QWEN4_MESSENGER_KEY:c.bridge.key,QWEN4_MESSENGER_PORT:String(c.bridge.port),QWEN4_MESSENGER_DORMANT:'1'}})
  let body=''
  term.stdout.setEncoding('utf8')
  term.stdout.on('data',chunk=>{body+=chunk})
  term.stderr.on('data',chunk=>{body+=chunk})
  const send=async text=>{term.stdin.write(text);await delay(200)}
  async function until(pattern) {
    for(let i=0;i<65;i++){
      if(pattern.test(body.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g,''))) {body='';return}
      await delay(110)
    }
    assert.fail(String(pattern)+' '+body.slice(-900))
  }
  try {
    await until(/shortcuts/)
    await send('/messenger telegram');await send('\r')
    await until(/BotFather/)
    await send('\r')
    await until(/t.me\/qwen_101_bot/)
    assert.equal(core.rooms.size,1)
    await send('/messenger telegram');await send('\r')
    await until(/BotFather/)
    await send('\x1b[B');await send('\r')
    await until(/mybots/)
    await send(token(102))
    assert.ok(!body.includes('xxxx'))
    await until(/●/)
    await send('\r')
    await until(/t.me\/qwen_102_bot/)
    assert.equal(core.db.bots.length,2)
    assert.equal(core.rooms.size,1)
  } finally {term.kill()}
})

test('new subscription supersedes a duplicate window, stale choices cannot cross sessions, grants are bot scoped',async t=>{
  const {attach,pair,send,core}=await fixture(t)
  const a=await attach('one'),b=await attach('two'),duplicate=await attach('one')
  await a.manage('token',token(101))
  await b.manage('token',token(102))
  await duplicate.manage('connect')
  const code=await pair(a)
  assert.match(await b.control('telegram '+code),/확인하세요/)
  await pair(b,'102')
  await pair(duplicate)
  await send('테스트')
  assert.equal(await a.next(),null)
  assert.equal(await b.next(),null)
  assert.equal((await duplicate.next()).text,'테스트')
  await b.manage('select','101')
  await pair(b)
  const old=(await send('테스트')).k.keyboard[1][0].text
  b.session=randomUUID()
  await b.next()
  await pair(b)
  assert.match((await send(old)).text,/만료/)
  await send('[two] unsubscribe')
  assert.match(await b.control('status'),/미구독/)
  assert.match(await duplicate.control('status'),/구독 중/)
  await send('unsubscribe')
  assert.equal(await duplicate.next(),null)
  assert.equal(core.rooms.size,1)
})

test('a real polling adapter delivers a queued reply after another project reloads the same token', async t=>{
  const {runPlatform}=await import('../../messenger/platforms.mjs')
  const {attach,pair,core}=await fixture(t)
  core.deps.run=runPlatform
  const sent=[]
  let update, polls=0
  const original=globalThis.fetch
  t.mock.method(globalThis,'fetch',async (url,opt)=>{
    if(!String(url).startsWith('https://api.telegram.org/'))return original(url,opt)
    opt.signal.throwIfAborted()
    if (String(url).endsWith('/sendMessage')) {
      sent.push(JSON.parse(opt.body))
      return Response.json({ok:true})
    }
    polls++
    if(update) {
      const u=update
      update=undefined
      return Response.json({ok:true,result:[u]})
    }
    await once(opt.signal,'abort')
    throw Error('stopped')
  })
  const a=await attach('one'),b=await attach('two')
  await a.manage('token',token(101))
  await b.manage('select','101')
  assert.equal(polls,1)
  await pair(a)
  update={update_id:99,message:{chat:{id:1,type:'private'},from:{id:1},text:'[one] 확인'}}
  await b.manage('reload')
  const job=await a.next()
  assert.equal(job.text,'확인')
  await b.manage('reload')
  await a.rpc('finish',{id:job.id,text:'완료'})
  assert.equal(sent.length,1)
  assert.equal(sent[0].chat_id,1)
  assert.match(sent[0].text,/완료/)
})
