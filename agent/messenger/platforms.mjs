// External connections live in the gateway process. Adapters expose only DM text and a scoped reply.
import { setTimeout as pause } from 'node:timers/promises'

export function telegramDM(update, send) {
  if (!Number.isSafeInteger(update.update_id)) return
  const m = update.message
  if (m?.chat?.type !== 'private' || !m.from?.id || m.from.is_bot || !m.chat.id || typeof m.text !== 'string') return
  return {platform: 'telegram', id: String(update.update_id), room: String(m.chat.id), sender: String(m.from.id),
    text: m.text, reply: (text, keyboard) => send({chat_id: m.chat.id, text, ...(keyboard && {reply_markup: keyboard}), link_preview_options: {is_disabled: true}})}
}

export function slackDM(frame, send) {
  const payload = frame.payload
  const m = payload?.event
  if (frame.type !== 'events_api' || !payload?.event_id || !payload.team_id ||
      m?.type !== 'message' || m.channel_type !== 'im' || !m.user || !m.channel ||
      m.subtype || m.bot_id || m.bot_profile || typeof m.text !== 'string') return
  return {platform: 'slack', team: payload.team_id, id: payload.event_id, room: m.channel, sender: m.user,
    text: m.text.replace(/&(amp|lt|gt);/g, (_, entity) => ({amp: '&', lt: '<', gt: '>'})[entity]),
    reply: text => send({channel: m.channel, ...(m.thread_ts && {thread_ts: m.thread_ts}),
      text, mrkdwn: false, unfurl_links: false, unfurl_media: false})}
}

class PlatformError extends Error {
  constructor(label, permanent = false, delay = 0) { super(label); this.permanent = permanent; this.delay = delay }
}

async function post(url, body, headers, signal, form = false) {
  const response = await fetch(url, {method: 'POST', redirect: 'error',
    headers: {...headers, 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json'},
    body: form ? new URLSearchParams(body) : JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(35_000)])})
  if (!response.ok) throw new PlatformError('HTTP ' + response.status,
    [401, 403, 404, 409].includes(response.status), Number(response.headers.get('retry-after')) * 1000)
  const data = await response.json()
  if (data.ok === false) {
    const reason = ['invalid_auth','not_authed','token_revoked','account_inactive','missing_scope','not_allowed_token_type'].includes(data.error)
    throw new PlatformError(reason ? data.error : 'API 요청 거절', reason)
  }
  return data
}

export function slackSocket(url, deliver, sendReply, status, signal, Socket = WebSocket) {
  return new Promise((resolve, reject) => {
    const socket = new Socket(url)
    const stop = () => socket.close()
    const handshake = setTimeout(stop, 20_000)
    signal.addEventListener('abort', stop, {once: true})
    if (signal.aborted) stop()
    socket.addEventListener('error', () => {}) // close follows error; the signed socket URL is secret
    socket.addEventListener('message', e => {
      try {
        const frame = JSON.parse(e.data)
        if (frame.envelope_id) socket.send(JSON.stringify({envelope_id: frame.envelope_id}))
        if (frame.type === 'disconnect') return stop()
        if (frame.type === 'hello') { clearTimeout(handshake); status('연결됨') }
        const dm = slackDM(frame, sendReply)
        if (dm) deliver(dm)
      } catch { stop() }
    })
    socket.addEventListener('close', e => {
      clearTimeout(handshake)
      signal.removeEventListener('abort', stop)
      if (signal.aborted) resolve()
      else reject(new PlatformError('소켓 종료 ' + e.code))
    }, {once: true})
  })
}

export async function runPlatform(platform, env, session, status, signal) {
  const deliver = dm => { void session.receive(dm).catch(() => status('답장 전송 실패 · DM에서 재시도')) }
  const slack = (method, token, body, form) => post('https://slack.com/api/' + method, body, {Authorization: 'Bearer ' + token}, signal, form)
  const telegram = (method, body) => post('https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/' + method, body, {}, signal)
  // A job can finish after a same-token reload. Its original send closure must
  // use the new poller's signal, not the cancelled connection.
  if (platform === 'telegram') session.sendTelegram = body => telegram('sendMessage',body)
  let offset = 0, backoff = 1000, slackIdentity
  const update = value => { status(value); if (value === '연결됨') backoff = 1000 }
  while (!signal.aborted) {
    try {
      if (platform === 'telegram') {
        const data = await telegram('getUpdates', {offset, timeout: 20, allowed_updates: ['message']})
        update('연결됨')
        for (const u of data.result) {
          offset = u.update_id + 1
          const dm = telegramDM(u, body => session.sendTelegram(body))
          if (dm) deliver(dm)
        }
      } else {
        slackIdentity ??= await slack('auth.test', env.SLACK_BOT_TOKEN, {})
        const {url} = await slack('apps.connections.open', env.SLACK_APP_TOKEN, {}, true)
        if (new URL(url).protocol !== 'wss:') throw new PlatformError('잘못된 소켓 주소', true)
        await slackSocket(url, dm => {
          if (dm.team === slackIdentity.team_id) deliver(dm)
        }, body => slack('chat.postMessage', env.SLACK_BOT_TOKEN, body), update, signal)
      }
    } catch (error) {
      if (signal.aborted) return
      const reason = error instanceof PlatformError ? error.message : '네트워크 오류'
      status(reason + (error.permanent ? ' · 설정 확인 후 /messenger reload ' + platform : ' · 재연결 중'))
      if (error.permanent) return
      await pause(Math.max(backoff, Math.min(error.delay || 0, 300_000)), undefined, {signal}).catch(() => {})
      backoff = Math.min(30_000, backoff * 2)
    }
  }
}
