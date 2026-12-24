import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { MessengerSession } from './session.mjs'
import { TelegramClient, projectInfo } from './telegram-client.mjs'
import { request as hubRequest } from '../hub/ipc.mjs'
import { Connections } from './connections.mjs'

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
export async function serveBridge(session, status = new Map(), onReady = () => {}, manage, telegram) {
  const key = randomBytes(32).toString('hex')
  const server = createServer({requestTimeout: 5000, headersTimeout: 5000}, async (req, res) => {
    function reply(code, data) {
      res.writeHead(code, {'content-type': 'application/json', 'cache-control': 'no-store'})
      res.end(JSON.stringify(data))
    }
    if (req.headers.origin || req.method !== 'POST' || req.headers.authorization !== 'Bearer ' + key) return reply(403, null)
    try {
      let size = 0
      const chunks = []
      for await (const chunk of req) {
        size += chunk.length
        if (size > 512_000) return reply(413, null)
        chunks.push(chunk)
      }
      const data = JSON.parse(Buffer.concat(chunks))
      if (!uuid.test(data.session)) return reply(400, null)
      if (req.url === '/poll') {
        session.select(data.session)
        onReady(data.session)
        const local = data.idle === true ? session.next() : null
        const remote = await telegram?.request('poll',{session:data.session,idle:data.idle===true && !local})
        return reply(200, local || remote || null)
      }
      if (data.session !== session.id) return reply(409, null)
      if (req.url === '/manage' && manage && ['connect','reload','token','disconnect','list','select','keywords'].includes(data.action) &&
          session.platforms.includes(data.platform)) {
        if (telegram && data.platform==='telegram') {
          const fromEnv=data.action==='select' && data.token==='environment'
          const result=await telegram.request('manage',{session:data.session,
            action:fromEnv?'token':data.action,value:fromEnv?process.env.TELEGRAM_BOT_TOKEN:data.token})
          if (data.action==='list' && process.env.TELEGRAM_BOT_TOKEN) result.environment=true
          return reply(200,result)
        }
        if (data.platform==='slack' && !['connect','reload','disconnect'].includes(data.action)) return reply(400,null)
        return reply(200, await manage(data.platform, data.action, data.token))
      }
      if (req.url === '/control' && ['subscribe','unsubscribe','approve-code'].includes(data.action) && typeof data.args === 'string') {
        let result
        if (telegram && /^telegram(?:\s|$)/.test(data.args.trim())) {
          result = await telegram.request('control',data) || '먼저 /messenger telegram 에서 봇을 선택하세요.'
        } else {
          result = session.control(data.action, data.args)
          if (telegram && data.action==='approve-code' && !result)
            result = await telegram.request('control',data)
        }
        if (data.action === 'subscribe' && ['', 'status'].includes(data.args.trim())) {
          if (telegram) {
            const info = await telegram.request('status',{session:data.session}) || '연결 전 · /messenger telegram'
            result = result.split('\n').filter(line=>!line.startsWith('telegram ')).concat('telegram · '+info).join('\n')
          }
          for (const [p,s] of status) if (!telegram || p!=='telegram') result+='\n'+p+' 연결 상태 · '+s
        }
        return reply(200, result?.trimEnd() ?? null)
      }
      if (req.url === '/permission-window' && uuid.test(data.id) && typeof data.tool === 'string' && /^[\w.-]{1,128}$/.test(data.tool)) {
        const job = session.jobs.get(data.id)
        if (!job && telegram) return reply(200,await telegram.request('permission-window',data))
        if (job?.state !== 'running' || session.grants.get(job.platform)?.key !== job.key) return reply(409, null)
        await job.reply(data.tool + ' 실행 권한을 기다리고 있습니다. Mac의 Qwen 터미널에서 명령과 범위를 확인한 뒤 허용 또는 거절을 선택하세요.')
        return reply(200, true)
      }
      if (req.url === '/question' && uuid.test(data.id) && uuid.test(data.questionId))
        return reply(200, telegram && !session.jobs.has(data.id) ? await telegram.request('question',data)
          : await session.question(data.id, data.questionId, data.question))
      if (req.url === '/finish' && uuid.test(data.id) && typeof data.text === 'string') {
        const platform = session.jobs.get(data.id)?.platform
        if (!platform && telegram) return reply(200,await telegram.request('finish',data))
        void session.finish(data.id, data.text).catch(() => {
          if (platform) status.set(platform, '답장 전송 실패 · 봇 DM에 result 입력')
        })
        return reply(200, true)
      }
      reply(400, null)
    } catch { if (!res.headersSent) reply(400, null) }
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return {server, key, port: server.address().port}
}

export const RELOAD = 75
async function main() {
  const platforms = ['slack','telegram']
  const session = new MessengerSession(platforms)
  const status = new Map(platforms.map(p => [p, '연결 전 · /messenger ' + p]))
  const connections = new Connections(session, status)
  const args=process.argv.slice(2)
  const directory=args.indexOf('--workspace')
  const workspace=directory<0 ? process.cwd() : args[directory+1].replace(/^~(?=\/|$)/,process.env.HOME)
  const project=projectInfo(workspace)
  const telegram=new TelegramClient(project)
  // Only the installation project may surface its life inbox, and only to a live grant.
  const owner=projectInfo(fileURLToPath(new URL('../../',import.meta.url)))
  let nextNotice=0
  async function checkInbox(id){
    if(project.key!==owner.key||Date.now()<nextNotice||(!session.grants.size&&!telegram.socket))return
    nextNotice=Date.now()+15000
    try{
      const {at}=await hubRequest({op:'delivery'},undefined,2000)
      if(!at||id!==session.id)return
      await Promise.all([session.hubNotice('slack',at),telegram.request('hub-notice',{session:id,at})])
    }catch{} // The encrypted inbox remains available when a transport is offline.
  }
  const auto=process.env.QWEN4_MESSENGER_AUTOSTART==='1'
  const restore=telegram.bound()
  let started = false
  const {server, key, port} = await serveBridge(session, status, id => {
    void checkInbox(id)
    if (started) return
    started = true
    if (auto) void connections.manage('slack','connect').catch(()=>status.set('slack','연결 실패'))
    if (auto || restore) void telegram.request('manage',{session:id,action:'connect'}).catch(()=>{})
  }, (...args) => connections.manage(...args), telegram)
  const env = {...process.env}
  for (const k of ['TELEGRAM_BOT_TOKEN','SLACK_APP_TOKEN','SLACK_BOT_TOKEN','QWEN4_MESSENGER_AUTOSTART']) delete env[k]
  if (!auto && !restore) env.QWEN4_MESSENGER_DORMANT = '1'
  env.QWEN4_MESSENGER_KEY = key
  env.QWEN4_MESSENGER_PORT = String(port)
  const cli = fileURLToPath(new URL('../bin/qwen-local-cli.sh', import.meta.url))
  let child
  process.on('SIGINT', () => {}) // The foreground TUI receives terminal Ctrl+C directly.
  for (const sig of ['SIGTERM', 'SIGHUP']) process.on(sig, () => child?.kill(sig))
  try {
    // /reload ends the CLI with RELOAD. The same terminal then starts it again on the
    // conversation it just left, with freshly loaded code, manuals and settings.
    const resume = args.some(a => ['-c', '--continue', '-r', '--resume'].includes(a)) ? [] : ['--continue']
    for (let again = [];;) {
      child = spawn(cli, ['--mcp-port', String(port), ...args, ...again], {stdio: 'inherit', env})
      const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve) })
      process.exitCode = code ?? 1
      if (code !== RELOAD) break
      again = resume
      started = false
    }
  } finally {
    telegram.close()
    await connections.close()
    session.reset()
    server.close()
    server.closeAllConnections()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
