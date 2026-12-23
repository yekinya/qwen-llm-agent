import * as React from 'react'
import { useState } from 'react'
import { useTerminalSize } from '../hooks/useTerminalSize.js'
import { Box, Text, useInput } from '../ink.js'
import { chooseSelf, sendOtp, storeLogin, storeRemote, storeSiteLogin } from '../local/ownerRun.js'
import TextInput from './TextInput.js'

// The shared text input leaves the last six characters of a masked value
// readable, which suits a pasted token but not a password. This field shows
// only how many characters were typed.
function Hidden({ value, onChange, onSubmit }: { value: string; onChange: (value: string) => void; onSubmit: (value: string) => void }) {
  useInput((input, key) => {
    if (key.return) return onSubmit(value)
    if (key.backspace || key.delete) return onChange([...value].slice(0, -1).join(''))
    if (key.ctrl && input === 'u') return onChange('')
    if (key.ctrl || key.meta || key.escape || key.tab || key.upArrow || key.downArrow || key.leftArrow || key.rightArrow) return
    const typed = input.replace(/[\r\n]+$/, '').replace(/[\x00-\x1f\x7f]/g, '')
    if (typed) onChange(value + typed)
  })
  return <Text>{'*'.repeat([...value].length)}<Text inverse> </Text></Text>
}

/**
 * Asks the owner for a test login and hands it to the host vault. The values
 * stay in this component until they are sent; nothing is echoed or logged.
 */
// "직접", "내가 직접 할게" typed where the ID goes: the owner means to log in themselves.
const selfWords = /^(?:직접|직접\s*(?:로그인|할게|하기|할래)|내가\s*직접\s*(?:할게|하기|할래|로그인(?:할게)?)?)[.!]?$/

/** A site login: type the account here, or log in yourself in a window the host opens with nothing filled in. */
export function LoginPrompt({ alias, site = false, remote, onAddress, hint, onDone }: { alias: string; site?: boolean; remote?: 'account' | 'secret'; onAddress?: (email: string) => void; hint?: string; onDone: (stored: boolean | 'self') => void }) {
  const mail = remote && alias.startsWith('mail:')
  const [step, setStep] = useState<'choose' | 'user' | 'password' | 'saving'>(remote === 'secret' ? 'password' : site && !remote ? 'choose' : 'user')
  const [choice, setChoice] = useState(0)
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const [offset, setOffset] = useState(0)
  const [error, setError] = useState('')
  const columns = Math.max(20, useTerminalSize().columns - 16)
  const self = () => {
    setStep('saving')
    void chooseSelf(alias).then(ok => ok ? onDone('self') : (setError('호스트에 전달하지 못했습니다. qwen secret status 를 확인하세요.'), setStep('choose')))
  }
  useInput((input, key) => {
    if (key.escape && step !== 'saving') return onDone(false)
    if (step !== 'choose') return
    if (key.upArrow || key.downArrow || key.tab) return setChoice(c => 1 - c)
    if (input === '1') return setStep('user')
    if (input === '2') return self()
    if (key.return) return choice === 0 ? setStep('user') : self()
  })
  const next = (value: string) => {
    if (!value) return onDone(false)
    if (site && !remote && step === 'user' && selfWords.test(value.trim())) return self()
    if (/[\x00-\x1f]/.test(value) || value.length > 4096) return setError('줄바꿈이나 제어 문자가 없는 4096자 이하의 값을 입력하세요.')
    setError('')
    setOffset(0)
    if (step === 'user' && mail) {
      if (value.length > 254 || !/^[a-z0-9._+-]{1,64}@(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,63}$/i.test(value.trim()))
        return setError('메일 주소를 확인해 주세요.')
      if (onAddress) return onAddress(value.trim())
    }
    if (step === 'user') return setStep('password')
    setStep('saving')
    void (remote ? storeRemote : site ? storeSiteLogin : storeLogin)(alias, user, value).then(names => {
      setPassword('')
      if (names) return onDone(true)
      setError(mail ? '전달하지 못했습니다. 소유자 세션을 확인해 주세요.' : '보관하지 못했습니다. 키체인 잠금과 qwen secret status 를 확인하세요.')
      setStep('password')
    })
  }
  return <Box flexDirection="column" borderStyle="round" borderColor="permission" paddingX={1} marginTop={1}>
    <Text bold>{mail ? '메일 계정 연결' : remote ? '접속 인증' : site ? '사이트 로그인' : '로그인 보관'} · {mail ? alias.slice(5).replaceAll('/', '+').replace(/^all(?=:|$)/, '자동 설정') : alias}</Text>
    {mail ? <>
      <Text dimColor>{hint || (step === 'user' ? '연결할 메일 주소를 입력해 주세요.' : '메일 서비스의 IMAP과 SMTP 서버를 확인해 주세요.')}</Text>
      {step === 'password' && !hint && <Text dimColor>2단계 인증과 IMAP 사용을 확인해 주세요. 지메일 앱 비밀번호 발급 · https://myaccount.google.com/apppasswords</Text>}
      <Text dimColor>앱 비밀번호는 인증 후 암호화해 보관합니다. 대화에 입력하지 마세요.</Text>
    </> : remote ? <>
      <Text dimColor>{remote === 'secret' ? '찾은 키로는 접속하지 못했습니다. 이 서버의 비밀번호 또는 키 파일의 암호를 입력하세요.' : '이 대상의 계정 이름과 비밀번호·액세스 토큰을 입력하세요. (AWS: 액세스 키 ID와 비밀 액세스 키)'}</Text>
      <Text dimColor>입력한 값은 이 대상의 인증에만 쓰이고 모델과 대화 기록에는 전달되지 않습니다. 접속에 성공하면 암호화 보관소에 저장하고, 거절되면 폐기합니다.</Text>
    </> : site ? <>
      <Text dimColor>이 사이트에 로그인할 계정입니다. 입력한 값은 이 사이트의 로그인 화면에만 입력되고 모델과 대화 기록에는 전달되지 않습니다.</Text>
      <Text dimColor>로그인에 성공하면 암호화 보관소에 저장해 다음부터 묻지 않고, 사이트가 거절하면 폐기합니다.</Text>
    </> : <>
      <Text dimColor>이 프로젝트의 로컬 앱 테스트용 계정입니다. 암호화 보관소에 저장되며 모델과 대화 기록에는 전달되지 않습니다.</Text>
      <Text dimColor>테스트 대상 앱의 서버는 이 값을 받습니다. 개발·테스트용 계정만 입력하세요.</Text>
    </>}
    {step === 'choose' && <Box flexDirection="column" marginTop={1}>
      <Text>{choice === 0 ? '❯ ' : '  '}1. 아이디·비밀번호 입력 <Text dimColor>· 창에 미리 채우고, 로그인에 성공하면 보관합니다</Text></Text>
      <Text>{choice === 1 ? '❯ ' : '  '}2. 직접 로그인 <Text dimColor>· 아무것도 채우지 않은 창만 열고, 내가 로그인할 때까지 기다립니다</Text></Text>
    </Box>}
    {step !== 'choose' && remote !== 'secret' && <Box marginTop={1}>
      <Text>{mail ? '메일 주소 › ' : '아이디    › '}</Text>
      {step === 'user'
        ? <TextInput value={user} onChange={setUser} onSubmit={next} cursorOffset={offset} onChangeCursorOffset={setOffset} columns={columns} focus showCursor />
        : <Text>{user}</Text>}
    </Box>}
    {step !== 'user' && step !== 'choose' && <Box marginTop={remote === 'secret' ? 1 : 0}>
      <Text>{mail ? '앱 비밀번호 › ' : '비밀번호  › '}</Text>
      {step === 'password'
        ? <Hidden value={password} onChange={setPassword} onSubmit={next} />
        : <Text dimColor>보관하는 중…</Text>}
    </Box>}
    {error ? <Text color="error">{error}</Text> : null}
    <Text dimColor>{step === 'choose' ? '↑↓ 또는 1·2 선택 · Enter 확인 · Esc 취소' : site && !remote && step === 'user' ? 'Enter 다음 · 아이디 칸에 "직접"을 입력하면 직접 로그인 · 빈 값으로 Enter 또는 Esc 취소' : 'Enter 다음 · 빈 값으로 Enter 또는 Esc 취소'}</Text>
  </Box>
}

/** The second factor of a site login: the owner has a minute, after which the login is given up. */
/** The owner logs in in a browser window. This only shows what to do, and lets them finish early or give up. */
export function OwnPrompt({ site, self = false, seconds = self ? 300 : 180, onDone }: { site: string; self?: boolean; seconds?: number; onDone: () => void }) {
  const [left, setLeft] = useState(seconds)
  const [sent, setSent] = useState(false)
  const finish = (value: string | null) => {
    if (sent) return
    setSent(true)
    void sendOtp(value).finally(onDone)
  }
  React.useEffect(() => {
    const timer = setInterval(() => setLeft(n => n - 1), 1000)
    return () => clearInterval(timer)
  }, [])
  React.useEffect(() => { if (left <= 0) finish(null) }, [left])
  useInput((_input, key) => { if (key.escape) finish(null); else if (key.return) finish('done') })
  return <Box flexDirection="column" borderStyle="round" borderColor="permission" paddingX={1} marginTop={1}>
    <Text bold>{self ? '직접 로그인' : '브라우저 창에서 로그인'} · {site}</Text>
    {self ? <>
      <Text dimColor>원격 제어 없는 Chromium 창을 열었습니다. 아이디와 비밀번호는 입력하지 않았습니다.</Text>
      <Text>그 창에서 직접 로그인하세요. 2차 인증이나 사람 확인도 그 창에서 마치면 됩니다.</Text>
      <Text dimColor>로그인되면 자동으로 이어집니다. 이어지지 않으면 여기서 Enter를 누르세요. 입력한 값은 보거나 보관하지 않고, 로그인된 상태만 보관합니다.</Text>
    </> : <>
      <Text dimColor>이 사이트의 사람 확인은 원격 제어되는 브라우저를 거절해서, 원격 제어 없는 Chromium 창을 열었습니다.</Text>
      <Text>아이디와 비밀번호가 입력되어 있습니다. 사람 확인이 끝나면 그 창에서 로그인 버튼을 누르세요.</Text>
      <Text dimColor>로그인되면 자동으로 이어집니다. 값이 다르면 그 창에서 고쳐 입력해도 됩니다.</Text>
    </>}
    <Text dimColor>{sent ? '전달했습니다…' : 'Enter 로그인을 마쳤음 · Esc 그만두기 · ' + Math.max(0, left) + '초 남음'}</Text>
  </Box>
}

export function CodePrompt({ site, seconds = 60, onDone }: { site: string; seconds?: number; onDone: () => void }) {
  const [code, setCode] = useState('')
  const [offset, setOffset] = useState(0)
  const [left, setLeft] = useState(seconds)
  const [sent, setSent] = useState(false)
  const finish = (value: string | null) => {
    if (sent) return
    setSent(true)
    void sendOtp(value).finally(onDone)
  }
  React.useEffect(() => {
    const timer = setInterval(() => setLeft(n => n - 1), 1000)
    return () => clearInterval(timer)
  }, [])
  React.useEffect(() => { if (left <= 0) finish(null) }, [left])
  useInput((_input, key) => { if (key.escape) finish(null) })
  return <Box flexDirection="column" borderStyle="round" borderColor="permission" paddingX={1} marginTop={1}>
    <Text bold>2차 인증 · {site}</Text>
    <Text dimColor>사이트가 인증 코드를 요청했습니다. 문자, 메일, 인증 앱의 코드를 입력하세요. 코드는 이 사이트에만 입력됩니다.</Text>
    <Box marginTop={1}>
      <Text>{'인증 코드 › '}</Text>
      {sent ? <Text dimColor>전달했습니다…</Text>
        : <TextInput value={code} onChange={setCode} onSubmit={value => finish(/^[\w -]{4,12}$/.test(value.trim()) ? value.trim() : null)}
            cursorOffset={offset} onChangeCursorOffset={setOffset} columns={24} focus showCursor />}
    </Box>
    <Text dimColor>Enter 전달 · Esc 건너뛰기 · {Math.max(0, left)}초 뒤 자동으로 건너뜁니다</Text>
  </Box>
}
