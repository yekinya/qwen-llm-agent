import { readFileSync, unlinkSync } from 'node:fs'

// A command the sandbox stopped can run outside it once the owner approves.
// The host leaves the key for that route in a file. It is read and deleted here,
// at the first import and before any tool or hook starts, so that no command
// the model runs can find the key. It is never placed in the environment.
let key = ''
const keyFile = process.env.QWEN4_RUN_KEY_FILE
if (keyFile) {
  try { key = readFileSync(keyFile, 'utf8').trim() } catch {}
  // A key that could not be deleted stays readable, so it is not used.
  try { unlinkSync(keyFile) } catch { key = '' }
}
delete process.env.QWEN4_RUN_KEY_FILE
const base = process.env.QWEN4_CATALOG_ENDPOINT
const endpoint = /^[\w-]{20,}$/.test(key) && base ? new URL('/' + key + '/run/', base).href : ''

export type OwnerRunResult = { code: number; stdout: string; stderr: string; timedOut: boolean } | { refused: string }

/** True in a main session whose owner can be asked. */
export const ownerRunAvailable = () => !!endpoint

/** A failure the sandbox caused, as opposed to a failure of the command itself. */
export function sandboxStopped(code: number, output: string): boolean {
  return code !== 0 && /Operation not permitted|\bEPERM\b|mach_port_rendezvous|bootstrap_check_in/.test(output)
}

export const outsideTitle = '샌드박스 밖에서 실행 · 오너 승인'
export const outsideReason = '샌드박스가 막은 명령입니다. 승인하면 이 명령 그대로 샌드박스 밖(오너의 터미널 권한)에서 한 번 실행합니다.'
export const outsideDeclined = '오너가 샌드박스 밖 실행을 승인하지 않았습니다. 같은 명령을 반복하지 말고 프로젝트 폴더 안에서 가능한 방법으로 진행하거나, 할 수 없는 부분을 최종 보고에 적으세요.'

export async function ownerRun(command: string, cwd: string, timeoutMs: number, signal?: AbortSignal): Promise<OwnerRunResult> {
  if (!endpoint) return { refused: '이 세션에는 샌드박스 밖 실행 경로가 없습니다.' }
  const timeout = Math.max(1, Math.min(600, Math.ceil(timeoutMs / 1000)))
  try {
    const reply = await fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command, cwd, timeout }),
      signal: AbortSignal.any([AbortSignal.timeout((timeout + 15) * 1000), ...(signal ? [signal] : [])]),
    })
    if (!reply.ok) return { refused: '호스트 실행 서비스 응답 ' + reply.status }
    return await reply.json() as OwnerRunResult
  } catch (error) {
    return { refused: '호스트 실행 실패 · ' + (error instanceof Error ? error.message : String(error)).slice(0, 120) }
  }
}

// Test logins for the project's local app. The owner types them into the
// session's own dialog; they go straight to the host vault on this write-only
// route. They are not written to the transcript, the model context, the
// environment or any file in the project.
const loginEndpoint = endpoint.replace(/run\/$/, 'login/')
export const loginAlias = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/
async function loginCall(body: object): Promise<string[] | undefined> {
  if (!loginEndpoint) return
  try {
    const reply = await fetch(loginEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(20000) })
    if (!reply.ok) return
    const data = await reply.json() as { names?: unknown }
    return Array.isArray(data.names) ? data.names.filter((n): n is string => typeof n === 'string') : undefined
  } catch { return }
}
/** Stores one login. Returns the project's alias names, or undefined when the vault could not be written. */
export const storeLogin = (alias: string, user: string, password: string) => loginCall({ alias, user, password })
export const loginNames = () => loginCall({ list: true })
/** Aliases a `qwen browser flow` run reported as not stored. */
export function missingLogins(output: string): string[] {
  return [...new Set([...output.matchAll(/보관된 로그인 없음 · ([A-Za-z][A-Za-z0-9_-]{0,39}) · /g)].map(m => m[1]!))].slice(0, 3)
}
export const loginStored = (names: string[]) => '[오너가 로그인 ' + names.join(', ') + ' 을(를) 입력해 보관했습니다. 같은 명령을 다시 실행한 결과입니다.]'
export const loginDeclined = '오너가 로그인 입력을 취소했습니다. 값을 묻거나 코드에 넣지 말고, 로그인이 필요한 흐름은 미검증으로 보고하세요.'

// "로그인 등록", "admin 로그인 정보 보관해줘": the owner wants to store a test login. Only a short
// sentence that ends at the verb counts; a longer one is a request to build something.
export function loginRequest(raw: string): string | undefined {
  const m = raw.trim().match(/^(?:qwen\s+)?(?:([A-Za-z][A-Za-z0-9_-]{0,39})\s+)?(?:테스트\s*)?(?:로그인|계정)\s*(?:정보)?\s*(?:을|를)?\s*(?:등록|보관|입력|저장)\s*(?:해\s*줘|해\s*주세요|할게|하자|해)?[.!]?$/)
  return m ? '/login' + (m[1] ? ' ' + m[1] : '') : undefined
}

// Sites the owner logs in to. `qwen browser login` reports that a login is
// missing or that a second factor is wanted; the owner answers in a dialog and
// the answer goes to the host on the same write-only route.
export const storeSiteLogin = (site: string, user: string, password: string) => loginCall({ site, user, password })
/** The owner logs in to this site themselves: the host opens a window with nothing filled in. */
export const chooseSelf = async (site: string) => !!(await loginCall({ site, self: true }))
export const loginSelf = (sites: string[]) => '[오너가 ' + sites.join(', ') + ' 에 직접 로그인하기로 했습니다. 아이디·비밀번호 없이 창을 열고 오너의 로그인을 기다린 결과입니다. 이 사이트는 앞으로도 오너가 직접 로그인합니다.]'
/** The one-time code, or null when the owner gave up or did not answer in time. */
export const sendOtp = (otp: string | null) => loginCall({ otp })
const siteName = '([a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::\\d{2,5})?)'
export function missingSites(output: string): string[] {
  return [...new Set([...output.matchAll(new RegExp('사이트 로그인 필요 · ' + siteName + ' · ', 'g'))].map(m => m[1]!))].slice(0, 1)
}
/** A site the owner is logging in to in their own browser window. */
export function awaitedOwn(output: string): string | undefined {
  return new RegExp('오너의 브라우저에서 로그인 대기 · ' + siteName + ' · ').exec(output)?.[1]
}
/** The window was opened for the owner to log in themselves, with nothing filled in. */
export const awaitedSelf = (output: string) => /오너의 브라우저에서 로그인 대기 · \S+ · 직접 로그인 · /.test(output)
export function awaitedCode(output: string): string | undefined {
  return new RegExp('2차 인증 코드 대기 · ' + siteName + ' · ').exec(output)?.[1]
}
// A logged-in site is acted on with the owner's identity, so the first command
// on each site in a session goes to the owner.
const approvedSites = new Set<string>()
export function siteCommand(command: string): string | undefined {
  const m = /(?:^|[\s;&|(])qwen\s+browser\s+(?:login|flow|open)\s+["']?(https?:\/\/[^\s"']+)/.exec(command)
  if (!m) return accessTarget(command)
  try {
    const url = new URL(m[1]!)
    return ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ? undefined : url.hostname.replace(/^www\./, '')
  } catch { return }
}
export const siteApproval = (command: string) => {
  const site = siteCommand(command)
  return site && !approvedSites.has(site) ? '이 세션에서 ' + site + ' 에 처음 접속합니다. ' + (accessTarget(command) ? '승인하면 이 세션 동안 오너의 키와 보관된 인증으로 이 대상에 명령을 실행할 수 있습니다.' : '승인하면 보관된 로그인 상태로 이 사이트를 조작할 수 있습니다.') : undefined
}
export const approveSite = (command: string) => { const site = siteCommand(command); if (site) approvedSites.add(site) }
export const siteReason = (reason: string) => reason.startsWith('이 세션에서 ') && reason.includes(' 에 처음 접속합니다.') || reason === remoteChange

// The owner's servers, repositories and devices: `qwen access`. The host finds
// a key or uses what the vault holds; when nothing opens the target it says so,
// the owner types the password, key passphrase or token here, and the same
// command runs again. What was typed is kept only after it worked.
export const storeRemote = (remote: string, user: string, secret: string) => loginCall({ remote, user, secret })
export function missingRemote(output: string): { name: string; account: boolean } | undefined {
  const m = /접속 인증 필요 · ([\w.@:/-]{1,300}) · (account|secret) · /.exec(output)
  return m ? { name: m[1]!, account: m[2] === 'account' } : undefined
}
const accessCall = /(?:^|[\s;&|(])qwen\s+access\s+(ssh|sftp|git|smb|aws|bluetooth)\s+([^\n;&|]*)/
/** What an access command reaches, as the owner would name it. Lists and lookups reach nothing. */
export function accessTarget(command: string): string | undefined {
  const m = accessCall.exec(command)
  if (!m) return
  const [kind, rest] = [m[1]!, m[2]!.trim()]
  const first = rest.split(/\s+/)[0]?.replace(/^["']|["']$/g, '') ?? ''
  if (kind === 'ssh' || kind === 'sftp') return /^[\w.@-]{1,300}$/.test(first) ? first : '서버'
  if (kind === 'smb') return /^\/\/[\w./-]{1,300}$/.test(first) ? first : '공유 폴더'
  if (kind === 'aws') return 'AWS 계정'
  if (kind === 'bluetooth') return /^(?:connect|disconnect|scan)$/.test(first) ? '블루투스 기기' : undefined
  const host = /(?:https|ssh):\/\/(?:[^\s/@]+@)?([\w.-]+)|[\w.-]+@([\w.-]+):/.exec(rest)
  return '저장소 ' + (host?.[1] ?? host?.[2] ?? '원격')
}
/** Deleting, moving or overwriting on a server cannot be taken back, so it is asked every time, in any mode. */
export const remoteChange = '원격 대상에서 지우거나 옮기거나 종료하는 명령입니다. 되돌릴 수 없으므로 매번 오너가 확인합니다.'
export function changesRemote(command: string): boolean {
  const m = accessCall.exec(command)
  if (!m) return false
  const rest = m[2]! + command.slice(m.index + m[0].length)
  if (m[1] === 'aws') return /(?:^|\s)(?:rm|rb|mv|sync\b.*--delete)(?=\s|$)|\b(?:delete|terminate|remove|purge|destroy|deregister|stop|reboot|revoke|detach)-[a-z-]+/.test(rest)
  if (m[1] === 'git') return /\s(?:--force\b|-f\b|--force-with-lease\b|--delete\b|--mirror\b|--prune\b)|\s\+?:\S|\s\+\S+/.test(' ' + rest)
  if (m[1] !== 'ssh' && m[1] !== 'sftp') return false
  return /(?:^|[\s;&|("'`]|\$\()(?:sudo\s+)?(?:rm|rmdir|unlink|mv|shred|dd|mkfs\S*|rename|truncate|reboot|shutdown|halt|poweroff|kill|killall|pkill|userdel|crontab\s+-r)(?=[\s"']|$)|\s--delete\b|\s-delete\b|\bgit\s+(?:clean|reset\s+--hard)\b|\b(?:drop|truncate)\s+(?:table|database)\b|\bsystemctl\s+(?:stop|disable|restart|mask)\b|\b(?:docker|podman)\s+(?:rm|rmi|stop|kill|(?:system|volume|image)\s+prune)\b|\bkubectl\s+delete\b/i.test(rest)
}
