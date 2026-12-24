import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { serveBridge } from '../../messenger/gateway.mjs'
import { MessengerSession } from '../../messenger/session.mjs'
import { runPlatform, slackDM, slackSocket, telegramDM } from '../../messenger/platforms.mjs'

function messenger() {
  let now = 0, n = 0
  const session = new MessengerSession(['slack','telegram'], () => now)
  session.select(randomUUID())
  async function send(text, changes = {}) {
    let reply
    await session.receive({platform: 'slack', team: 'T', room: 'D', sender: 'U', id: String(++n), text,
      reply: async body => { reply = body }, ...changes})
    return reply
  }
  async function subscribe(platform = 'slack') {
    const msg = await send('subscribe', {platform})
    const code = msg.split(' ').at(-1)
    assert.match(session.control('subscribe', platform + ' ' + code), /구독 완료/)
    return code
  }
  return {session, send, subscribe, expire: () => { now += 300_000 }}
}

test('a code is single use, platform scoped, expires, and binds sender, team, and DM', async () => {
  const {session, send, subscribe, expire} = messenger()
  const prompt = await send('subscribe')
  const code = prompt.split(' ').at(-1)
  assert.match(session.control('subscribe', 'telegram ' + code), /확인하세요/)
  await send('before approval')
  expire()
  assert.match(session.control('subscribe', 'slack ' + code), /확인하세요/)
  const used = await subscribe()
  assert.match(session.control('subscribe', 'slack ' + used), /확인하세요/)
  for (const changes of [{team:'other'}, {sender:'other'}, {room:'other'}, {platform:'telegram'}]) {
    await send('untrusted', changes)
    await send('unsubscribe', changes)
  }
  assert.equal(session.next(), null)
  await send('trusted', {id:'evt'})
  await send('trusted', {id:'evt'})
  assert.equal(session.jobs.size, 1)
  const job = session.next()
  assert.equal(job.text, 'trusted')
  assert.equal(session.next().id, job.id)
  await session.finish(job.id, 'reply')
  assert.equal(await send('result'), 'reply')
  assert.equal(await send('result', {sender:'other'}), undefined)
})

test('revocation, session switch, bounded queue, and response paging', async () => {
  const {session, send, subscribe} = messenger()
  await subscribe()
  await subscribe('telegram')
  assert.match(await send('/permissions'), /일반 텍스트/)
  for (let i=0;i<8;i++) await send('job ' + i)
  assert.match(await send('overflow'), /대기/)
  let job = session.next()
  await session.finish(job.id, '🦊'.repeat(2000))
  assert.match(await send('result'), /result 2/)
  assert.equal(await send('result 2'), '🦊'.repeat(50))
  assert.equal(await send('result', {platform:'telegram'}), '아직 완료된 답변이 없습니다.')
  job = session.next()
  await send('unsubscribe')
  await session.finish(job.id, 'private')
  assert.equal(session.next(), null)
  await send('still subscribed', {platform:'telegram'})
  assert.equal(session.next().platform, 'telegram')
  session.select(randomUUID())
  assert.equal(session.next(), null)
  assert.equal(session.grants.size, 0)
  assert.equal(await send('result', {platform:'telegram'}), undefined)
})

const slackFrame = {type:'events_api', envelope_id:'E', payload:{team_id:'T', event_id:'EV',
  event:{type:'message', user:'U', channel:'D', channel_type:'im', text:'subscribe', thread_ts:'1.2'}}}
const update = {update_id:37, message:{chat:{id:47,type:'private'},from:{id:47,is_bot:false},text:'subscribe'}}

test('Slack socket acknowledges an envelope before dispatch and restricts replies to its DM', async () => {
  let socket
  class Socket extends EventTarget {
    constructor() { super(); socket = this }
    send(data) { order.push(JSON.parse(data)) }
    close() { this.dispatchEvent(new Event('close')) }
  }
  const stop = new AbortController(), order = [], replies = []
  const ready = slackSocket('wss://test.invalid', dm => {order.push(dm.sender); void dm.reply('ok')},
    body => replies.push(body), value => order.push(value), stop.signal, Socket)
  const receive = f => socket.dispatchEvent(new MessageEvent('message', {data: JSON.stringify(f)}))
  receive({type:'hello'})
  receive(slackFrame)
  for (const fields of [{channel_type:'channel'}, {channel_type:'mpim'}, {subtype:'message_changed'}, {bot_id:'B'}])
    receive({...slackFrame, payload:{...slackFrame.payload, event:{...slackFrame.payload.event,...fields}}})
  assert.deepEqual(order.slice(0,3), ['연결됨',{envelope_id:'E'},'U'])
  assert.equal(order.length, 7)
  assert.equal(replies.length, 1)
  assert.deepEqual(replies[0], {text:'ok',channel:'D',thread_ts:'1.2',mrkdwn:false,unfurl_links:false,unfurl_media:false})
  assert.equal(slackDM({type:'events_api'}, () => {}), undefined)
  assert.equal(slackDM({...slackFrame, payload: {...slackFrame.payload,
    event: {...slackFrame.payload.event, text:'a &lt; b &amp;&amp; x &gt; 0'}}}, () => {}).text, 'a < b && x > 0')
  stop.abort()
  await ready
})

test('Telegram polls with an offset, sends only in the originating private chat, leaves webhook settings alone', async t => {
  for (const change of [{chat:{type:'supergroup',id:47}}, {from:{is_bot:true,id:47}}, {text:undefined}])
    assert.equal(telegramDM({...update,message:{...update.message,...change}}, () => {}), undefined)
  const calls = [], states = []
  t.mock.method(globalThis,'fetch', async (url, options) => {
    const method = String(url).split('/').at(-1)
    const body = JSON.parse(options.body)
    calls.push({method,body})
    if (method === 'getUpdates' && body.offset) return new Response(null, {status:409})
    return Response.json({ok:true,result:method === 'getUpdates' ? [update] : {}})
  })
  const session = new MessengerSession(['telegram'])
  session.select(randomUUID())
  await runPlatform('telegram', {TELEGRAM_BOT_TOKEN:'fixture'}, session, value => states.push(value), new AbortController().signal)
  assert.deepEqual(calls.map(c => c.method), ['getUpdates','sendMessage','getUpdates'])
  assert.equal(calls[2].body.offset, 38)
  assert.equal(calls[1].body.chat_id, 47)
  assert.match(calls[1].body.text, /subscribe telegram/)
  assert.match(states.at(-1), /409/)
})

test('loopback control authenticates every operation and rejects cross-session results', async t => {
  const {session,send,subscribe} = messenger()
  const {server, key, port} = await serveBridge(session)
  t.after(() => { server.close(); server.closeAllConnections() })
  const id = randomUUID()
  const rpc = (path, body, token = key) => fetch('http://127.0.0.1:' + port + '/' + path,
    {method:'POST',headers:{authorization:'Bearer ' + token},body:JSON.stringify({session:id,...body})})
  assert.equal((await rpc('poll',{}, 'wrong')).status,403)
  assert.equal((await rpc('poll',{session:'not-a-uuid'})).status,400)
  await rpc('poll',{idle:false})
  await subscribe()
  await send('task')
  assert.equal(await (await rpc('poll',{idle:false})).json(),null)
  const job = await (await rpc('poll',{idle:true})).json()
  assert.equal(job.text,'task')
  assert.equal((await rpc('finish',{session:randomUUID(), id:job.id, text:'wrong'})).status,409)
  assert.equal((await rpc('finish',{id:job.id, text:'correct'})).status,200)
  assert.equal(await send('result'),'correct')
  assert.match(await (await rpc('control',{action:'unsubscribe',args:'slack'})).json(),/해제/)
  assert.equal(session.grants.size,0)
})

test('the CLI replies only to the correlated DM turn and suppresses mixed-turn content', {timeout:15000}, async t => {
  const {spawn} = await import('node:child_process')
  const {fileURLToPath} = await import('node:url')
  const {session,send,subscribe} = messenger()
  const replies = []
  let ready = false
  const {server,key,port} = await serveBridge(session, new Map(), () => {
    if (ready) return
    ready = true
    void subscribe().then(async () => {
      for (const text of ['one','two']) await send(text, {reply: async body => { replies.push(body) }})
    })
  })
  t.after(() => { server.close(); server.closeAllConnections() })
  const exercise = `
    import assert from 'node:assert/strict'
    const {watchMessenger,messengerTurn} = await import('./src/local/messenger.ts')
    const {getCommandQueueLength,enqueue} = await import('./src/utils/messageQueueManager.ts')
    const {processQueueIfReady} = await import('./src/utils/queueProcessor.ts')
    assert.equal(process.env.QWEN4_MESSENGER_KEY,undefined)
    let busy = false
    const stop = watchMessenger(() => busy || getCommandQueueLength() > 0)
    const user = uuid => ({type:'user', uuid})
    const output = blocks => ({type:'assistant', message:{content:blocks}})
    const text = text => ({type:'text',text})
    for (let i=0;i<2;i++) {
      const limit = Date.now()+5000
      while (!getCommandQueueLength() && Date.now()<limit) await Bun.sleep(10)
      assert.ok(getCommandQueueLength())
      enqueue({mode:'prompt',priority:'later',value:'private local prompt'})
      processQueueIfReady({executeInput: async ([cmd,...rest]) => {
        assert.equal(rest.length,0)
        assert.ok(cmd.messenger)
        assert.equal(cmd.skipSlashCommands,true)
        busy=true
        assert.equal(messengerTurn([user('local')]),undefined)
        const turn=messengerTurn([user(cmd.uuid)])
        turn.observe(output([text('private draft')]))
        turn.observe(output([{type:'tool_use',input:{private:'tool arguments'}}]))
        turn.observe(output([{type:'thinking',thinking:'private thinking'}]))
        if (i===1) turn.observe({type:'attachment',attachment:{type:'queued_command',commandMode:'prompt'}})
        turn.observe(output([text('final answer')]))
        turn.finish(true)
        busy=false
      }})
      processQueueIfReady({executeInput: async ([cmd]) => assert.equal(cmd.value,'private local prompt')})
    }
    await Bun.sleep(1200)
    stop()
  `
  const child = spawn(fileURLToPath(new URL('../../bin/bun', import.meta.url)), ['-e',exercise], {
    cwd:fileURLToPath(new URL('../../openclaude/',import.meta.url)), env:{...process.env,QWEN4_MESSENGER_KEY:key,QWEN4_MESSENGER_PORT:String(port)},
    stdio:['ignore','ignore','pipe'],
  })
  t.after(() => child.kill())
  let err = ''
  child.stderr.on('data', b => {err += b})
  assert.equal(await new Promise((r,j) => {child.once('exit',r); child.once('error',j)}),0,err)
  assert.equal(replies.length,2)
  assert.equal(replies[0],'final answer')
  assert.match(replies[1],/다른 입력/)
  assert.doesNotMatch(replies[1],/private|final answer/)
})

test('hot reload preserves the same subscription and revokes it on rotation or disconnect', async () => {
  const {Connections} = await import('../../messenger/connections.mjs')
  const {session,subscribe} = messenger()
  let token = null, released = 0
  const manager = new Connections(session,new Map(), {
    verify: async () => true, save: async t => {token=t},
    acquire: async () => {
      if (!token) return {error:'missing'}
      let done
      const exited = new Promise(resolve => {done=resolve})
      return {keys:{TELEGRAM_BOT_TOKEN:token},exited,release:()=>{released++;done()}}
    },
    run: async (_p,_k,_s,status,signal) => {status('연결됨');await new Promise(resolve => signal.addEventListener('abort',resolve,{once:true}))},
  })
  assert.match(await manager.manage('telegram','connect'),/BotFather/)
  assert.match(await manager.manage('telegram','token','broken'),/형식/)
  // Use a mock lease directly for rotation to avoid depending on inherited credentials.
  token='fixture'
  await manager.manage('telegram','connect')
  await subscribe('telegram')
  assert.match(await manager.manage('telegram','reload'),/구독 중/)
  assert.equal(released,1)
  token='rotated'
  await manager.manage('telegram','reload')
  assert.equal(session.grants.size,0)
  await subscribe('telegram')
  await manager.manage('telegram','disconnect')
  assert.equal(session.grants.size,0)
  assert.equal(released,3)
  await manager.close()
})

test('a bare local code approves only an existing pending pairing', async () => {
  const {session,send} = messenger()
  assert.equal(session.control('approve-code','face0000abcd'),null)
  const code=(await send('subscribe')).split(' ').at(-1)
  assert.match(session.control('approve-code',code),/구독 완료/)
  assert.equal(session.control('approve-code',code),null)
})

test('paired DM chooses one or several items and stale and unrelated answers cannot confirm an install', async () => {
  const {session, send, subscribe} = messenger()
  await subscribe('telegram')
  const replies = []
  const dm = {platform:'telegram', reply: async (text, keyboard) => replies.push({text, keyboard})}
  await send('install', dm)
  const {id} = session.next()
  const first = randomUUID()
  const q = {question:'대상을 선택하세요.', options:[{label:'one'}, {label:'two'}], multiSelect:true}
  assert.deepEqual(await session.question(id, first, q),{answer:null})
  const code = session.jobs.get(id).question.code
  assert.match(replies.at(-1).text,/☐ 2. two/)
  assert.ok(replies.at(-1).keyboard.keyboard.length === 3)
  const choose = '/선택 ' + code + ' '
  await send(choose+'1,2',{...dm, sender:'stranger'})
  assert.deepEqual(await session.question(id,first),{answer:null})
  await send(choose+'+1',dm); await send(choose+'+2',dm); await send(choose+'확인',dm)
  assert.deepEqual(await session.question(id,first),{answer:'one, two'})
  const second=randomUUID()
  await session.question(id,second,{...q,multiSelect:false})
  const nextCode=session.jobs.get(id).question.code
  await send(choose+'2',dm); await send('/선택 '+nextCode+' 1,2',dm)
  assert.deepEqual(await session.question(id,second),{answer:null})
  await send('/입력 '+nextCode+' source/context7',dm)
  assert.deepEqual(await session.question(id,second),{answer:'source/context7'})
  session.revoke('telegram')
  await assert.rejects(session.question(id,second))
})
