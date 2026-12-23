import * as React from 'react'
import { welcomeBanner } from '../../../core/welcome-banner.mjs'
import { modelSpeed } from '../../../model/model-options.mjs'
import { Ansi, BaseText, Box, Text, useStdin, wrapText } from '../ink.js'
import type { InputEvent } from '../ink/events/input-event.js'
import { isFullscreenEnvEnabled, isMouseClicksDisabled, isMouseTrackingEnabled } from '../utils/fullscreen.js'
import { useTerminalSize } from '../hooks/useTerminalSize.js'
import { threadLabels, elapsed, listThreads, openThreadStatus, sessionStart, waitForApproval, type Thread } from '../local/threadStatus.js'
import type { Message } from '../types/message.js'
import { formatTokens } from '../utils/format.js'
import { getMessagesAfterCompactBoundary } from '../utils/messages.js'
import { tokenCountFromLastAPIResponse, tokenCountWithEstimation } from '../utils/tokens.js'
import { getAutoCompactThreshold, isAutoCompactEnabled } from '../services/compact/autoCompact.js'
import { ProgressBar } from './design-system/ProgressBar.js'

import { truncatePathMiddle, truncateToWidth } from '../utils/truncate.js'
import { stringWidth } from '../ink/stringWidth.js'

const phaseColors = { '대기': 'planMode', '진행': 'suggestion', '승인 대기': 'warning', '오너 조치':'warning', '완료': 'success', '중단': 'warning', '오류': 'error' } as const

type OpenThread = (thread: Thread) => void

// The launcher's regular-screen welcome is hidden on entering the alternate screen.
export function SessionWelcome() {
  const { columns, rows } = useTerminalSize()
  const banner = React.useMemo(() => welcomeBanner(columns, rows), [columns, rows])
  return <Box flexDirection="column">
    <Ansi>{banner}</Ansi>
    <Text wrap="truncate-end">작업 폴더  {process.env.QWEN4_WORKSPACE}</Text>
    <Text wrap="truncate-end">모델 연결  {process.env.QWEN4_MODEL_SOCKET} · {process.env.OPENAI_MODEL}</Text>
    <Text dimColor wrap="truncate-end">{isMouseTrackingEnabled() ? '하단 작업 줄 클릭 또는 ' : ''}F6 작업 기록 · Esc 메인으로</Text>
  </Box>
}

function ThreadLine({ thread, now, open }: { thread: Thread; now: number; open?: OpenThread }) {
  const { location, kind, color, backgroundColor, phase, duration } = threadLabels(thread, now)
  const main = thread.id === 'main'
  const [hover, setHover] = React.useState(false)
  return <Box height={1} flexShrink={0} onClick={open && (() => open(thread))}
    onMouseEnter={open && (() => setHover(true))} onMouseLeave={open && (() => setHover(false))}>
    <Text wrap="truncate-end">
    {!main && <Text dimColor>{'  '.repeat(thread.depth || 1) + '└ '}</Text>}
    <BaseText color={color} backgroundColor={backgroundColor} bold underline={hover} inverse={hover}>{' '+kind+' '}</BaseText>
    <Text color={phaseColors[thread.phase]}> {phase}</Text><Text dimColor>{duration} | </Text>
    {main && location && <Text color="merged">{location}</Text>}
    {thread.tool && <Text color="suggestion">{thread.tool} | </Text>}<Text color="text">{thread.title}</Text>
    </Text>
  </Box>
}

const clock = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'medium' })
const StatusContext = React.createContext<{ now: number; threads: Thread[]; open?: OpenThread } | null>(null)

function sameRun(a: Thread, b: Thread) {
  return a.channel === b.channel && a.id === b.id && a.start === b.start
}

export function CodingStatusProvider({ enabled, approval, children }: {
  enabled: boolean
  approval?: string
  children: React.ReactNode
}) {
  const [now, setNow] = React.useState(Date.now)
  const [selected, select] = React.useState<Thread | null>(null)
  const { internal_eventEmitter: input } = useStdin()
  React.useEffect(() => {
    if (!enabled) return
    openThreadStatus()
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [enabled])
  React.useEffect(() => {
    if (!enabled || !approval) return
    waitForApproval(approval, true)
    return () => waitForApproval(approval, false)
  }, [enabled, approval])
  const status = React.useMemo(() => {
    if (!enabled) return null
    const all = listThreads(now)
    const threads = all.filter(thread =>
      thread.phase !== '완료' && !(thread.id === 'main' && thread.phase === '대기' && thread.start === 0))
    const clickable = isFullscreenEnvEnabled() && isMouseTrackingEnabled() && !isMouseClicksDisabled()
    return { now, threads, all, open: clickable ? select : undefined }
  }, [enabled, now])
  const first = status?.threads[0]
  React.useLayoutEffect(() => {
    if (!first || selected || !isFullscreenEnvEnabled()) return
    function openFirst(event: InputEvent) {
      if (event.keypress.name !== 'f6') return
      event.stopImmediatePropagation()
      select(first!)
    }
    input.prependListener('input', openFirst)
    return () => { input.removeListener('input', openFirst) }
  }, [input, first, selected])
  return <StatusContext.Provider value={status}>
    {children}
    {selected && status && <ThreadView key={[selected.channel, selected.id, selected.start].join('/')}
      selected={selected} current={status.all.find(t => sameRun(t, selected))}
      select={select} threads={status.threads} now={now} />}
  </StatusContext.Provider>
}

// Keep the REPL mounted behind a read-only layer. The selected run can end
// or disappear while the user is reading, so retain its last observed frame.
function ThreadView({ selected, current, select, threads, now }: {
  selected: Thread; current?: Thread; select: (t: Thread | null) => void; threads: Thread[]; now: number
}) {
  const { rows, columns } = useTerminalSize()
  const { internal_eventEmitter: input } = useStdin()
  const last = React.useRef({ thread: selected, now })
  React.useLayoutEffect(() => { if (current) last.current = { thread: current, now } }, [current, now])
  const thread = current ?? last.current.thread
  const [offset, setOffset] = React.useState<number | null>(null)
  const text = [
    thread.title, thread.preview || '기록된 응답이 없습니다. 새 출력이 도착하면 여기에 표시됩니다.',
    thread.incident, thread.progress,
  ].filter(Boolean).join('\n\n')
  const lines = React.useMemo(() => wrapText(text, Math.max(2, columns - 2), 'wrap').split('\n'), [text, columns])
  const height = Math.max(1, rows - 3)
  const bottom = Math.max(0, lines.length - height)
  const first = Math.min(offset ?? bottom, bottom)
  React.useLayoutEffect(() => {
    // The ordinary REPL binds Escape to cancellation. Consume it before
    // every prompt, task and permission handler, including while streaming.
    function handle(event: InputEvent) {
      event.stopImmediatePropagation()
      const k = event.key
      if (k.escape) return select(null)
      if (k.tab && threads.length) {
        const i = threads.findIndex(t => sameRun(t, selected))
        const next = k.shift ? (i < 0 ? threads.length : i) - 1 : i + 1
        return select(threads[(next + threads.length) % threads.length]!)
      }
      if (k.end) return setOffset(null)
      if (k.home) return setOffset(0)
      const delta = k.pageUp ? -height : k.pageDown ? height : k.upArrow ? -1 : k.downArrow ? 1 :
        k.wheelUp ? -3 : k.wheelDown ? 3 : 0
      if (delta) setOffset(from => {
        const next = Math.min(from ?? bottom, bottom) + delta
        return next >= bottom ? null : Math.max(0, next)
      })
    }
    input.prependListener('input', handle)
    return () => { input.removeListener('input', handle) }
  }, [input, select, selected, threads, bottom, height])

  const state = !current && !thread.end ? '연결 종료 · 마지막 기록' : thread.end ? '작업 종료' :
    offset === null ? '실시간' : '이전 기록'
  return <Box position="absolute" top={0} left={0} width={columns} height={rows} opaque
    flexDirection="column" overflow="hidden" onClick={e => e.stopImmediatePropagation()}>
    <ThreadLine thread={thread} now={current ? now : last.current.now} />
    <Text color="suggestion" wrap="truncate-end"> 작업 기록 · {state}</Text>
    <Box height={height} paddingX={1} flexDirection="column" overflow="hidden">
      <Text>{lines.slice(first, first + height).join('\n')}</Text>
    </Box>
    <Box onClick={() => select(null)}>
      <Text wrap="truncate-end"><Text color="planMode" bold underline> Esc 메인으로 </Text>
        <Text dimColor> · Tab 다른 작업 · ↑↓ 스크롤 · End 최신 · {Math.min(lines.length, first + height)}/{lines.length}</Text>
      </Text>
    </Box>
  </Box>
}

export function ProjectThreadStatus() {
  const status = React.useContext(StatusContext)
  const { rows } = useTerminalSize()
  if (!status?.threads.length) return null
  const { threads, now, open } = status
  const available = isFullscreenEnvEnabled() ? Math.max(2, Math.floor(rows * .75) - 10) : Math.max(2, rows - 12)
  const limit = threads.length > available ? available - 1 : available
  return <Box flexDirection="column" flexShrink={0}>
    {threads.slice(0, limit).map(t => <ThreadLine key={t.channel + t.id} thread={t} now={now} open={open} />)}
    {threads.length > limit && <Box onClick={open && (() => open(threads[limit]!))}>
      <Text dimColor underline={!!open}>+{threads.length - limit}개 스레드 · {open ? '클릭해서 보기' : '/threads'}</Text>
    </Box>}
  </Box>
}

export function CodingStatus({ messages }: { messages: Message[] }) {
  const status = React.useContext(StatusContext)
  const { columns } = useTerminalSize()
  const {used, estimated} = React.useMemo(() => {
    const active = getMessagesAfterCompactBoundary(messages)
    const measured = tokenCountFromLastAPIResponse(active)
    const used = tokenCountWithEstimation(active)
    return {used, estimated:!measured || used !== measured}
  }, [messages])
  if (!status) return null

  const { now } = status
  const max = Number(process.env.QWEN4_AGENT_CONTEXT)
  const ratio = max > 0 ? Math.min(1, used / max) : 0
  const usage = used > 0 ? (estimated ? '추정 ' : '') + Math.round(100 * ratio) + '% ' + formatTokens(used).toUpperCase() : '측정 전'
  const compactAt = isAutoCompactEnabled() ? getAutoCompactThreshold(process.env.OPENAI_MODEL || '') : 0
  const capacity = '/' + formatTokens(max).toUpperCase() + (columns >= 82 && compactAt > 0 ? ' · 자동 압축 ' + formatTokens(compactAt).toUpperCase() : '')
  const label = columns >= 55 ? 'Context ' : ''
  const barWidth = columns >= 60 ? 10 : 5
  const pathWidth = Math.max(1, columns - stringWidth(label + ' ' + usage + capacity) - barWidth - 1)
  const path = truncatePathMiddle((process.env.QWEN4_WORKSPACE || '').replace(/[\r\n\t]/g, ' '), pathWidth)
  const pressure = compactAt > 0 ? used / compactAt : 0
  const gaugeColor = pressure >= 1 || ratio >= .9 ? 'error' : pressure >= .9 || ratio >= .75 ? 'warning' : 'success'
  const model = process.env.QWEN4_DISPLAY_MODEL || process.env.OPENAI_MODEL || ''
  const options = process.env.QWEN4_MODEL_OPTIONS && JSON.parse(process.env.QWEN4_MODEL_OPTIONS)
  const modes = options ? ' · ' + modelSpeed(options, max) + ' · ' + options.thinking : ''
  const session = elapsed(now - sessionStart) + ' · ' + clock.format(now)
  const stackSession = stringWidth(model + modes + ' · ' + session) > columns
  const modelLabel = truncateToWidth(model, columns - stringWidth(modes))
  const info = (value: string) => <Text wrap="truncate-end" dimColor>{value}</Text>
  return <Box flexDirection="column" flexShrink={0}>
    <Box flexDirection={stackSession ? 'column' : 'row'}>
      <Text wrap="truncate-end"><Text color="suggestion">{modelLabel}</Text><Text dimColor>{modes}</Text></Text>
      {info((stackSession ? '' : ' · ') + session)}
    </Box>
    <Box width="100%" height={1} gap={1}>
      <Box flexShrink={0}>
        <Text>
          {label}<ProgressBar ratio={ratio} width={barWidth} fillColor={gaugeColor} />
          {' '}<Text color={gaugeColor}>{usage}</Text><Text dimColor>{capacity}</Text>
        </Text>
      </Box>
      <Box flexGrow={1} minWidth={0} justifyContent="flex-end">
        <Text color="merged" wrap="truncate-start">{path}</Text>
      </Box>
    </Box>
  </Box>
}
