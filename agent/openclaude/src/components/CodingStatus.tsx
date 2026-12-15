import * as React from 'react'
import { modelSpeed } from '../../../model-options.mjs'
import { Box, Text } from '../ink.js'
import { useTerminalSize } from '../hooks/useTerminalSize.js'
import { threadLabels, elapsed, listThreads, openThreadStatus, sessionStart, waitForApproval, type Thread } from '../local/threadStatus.js'
import type { Message } from '../types/message.js'
import { formatTokens } from '../utils/format.js'
import { getMessagesAfterCompactBoundary } from '../utils/messages.js'
import { tokenCountFromLastAPIResponse, tokenCountWithEstimation } from '../utils/tokens.js'
import { getAutoCompactThreshold, isAutoCompactEnabled } from '../services/compact/autoCompact.js'
import { useTheme } from './design-system/ThemeProvider.js'
import { ProgressBar } from './design-system/ProgressBar.js'

import { truncatePathMiddle, truncateToWidth } from '../utils/truncate.js'
import { stringWidth } from '../ink/stringWidth.js'

const phaseColors = { '대기': 'planMode', '진행': 'suggestion', '승인 대기': 'warning', '완료': 'success', '중단': 'warning', '오류': 'error' } as const

function ThreadLine({ thread, now }: { thread: Thread; now: number }) {
  const { location, kind, id, phase, duration } = threadLabels(thread, now)
  const [theme] = useTheme()
  const rgb = Number.parseInt(id.slice(1), 16)
  const brightness = .299 * (rgb >> 16) + .587 * ((rgb >> 8) & 255) + .114 * (rgb & 255)
  const readable = theme.startsWith('light') ? brightness < 135 : brightness > 105
  return <Text wrap="truncate-end">
    {thread.id === 'main' ? <Text color="merged">{location}</Text> : <Text dimColor>{'  '.repeat(thread.depth || 1) + '└ '}</Text>}
    <Text color={readable ? id : 'permission'} bold>{kind}</Text>{thread.id === 'main' && <Text dimColor>{' ' + id}</Text>}
    <Text dimColor> · </Text><Text color={phaseColors[thread.phase]}>{phase}</Text><Text dimColor>{duration} · </Text>
    {thread.tool && <Text color="suggestion">{thread.tool} · </Text>}<Text color="text">{thread.title}</Text>
  </Text>
}

const clock = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'medium' })
const StatusContext = React.createContext<{ now: number; threads: Thread[] } | null>(null)

export function CodingStatusProvider({ enabled, approval, children }: {
  enabled: boolean
  approval?: string
  children: React.ReactNode
}) {
  const [now, setNow] = React.useState(Date.now)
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
    const threads = listThreads(now).filter(thread =>
      thread.phase !== '완료' && !(thread.id === 'main' && thread.phase === '대기' && thread.start === 0))
    return { now, threads }
  }, [enabled, now])
  return <StatusContext.Provider value={status}>{children}</StatusContext.Provider>
}

export function ProjectThreadStatus() {
  const status = React.useContext(StatusContext)
  const { rows } = useTerminalSize()
  if (!status?.threads.length) return null
  const { threads, now } = status
  const limit = Math.max(2, rows - 12)
  return <Box flexDirection="column" flexShrink={0}>
    {threads.slice(0, limit).map(t => <ThreadLine key={t.channel + t.id} thread={t} now={now} />)}
    {threads.length > limit && <Text dimColor>+{threads.length - limit}개 스레드 · /threads</Text>}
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
  const compactAt = isAutoCompactEnabled() ? getAutoCompactThreshold(process.env.OPENAI_MODEL || 'qwen4') : 0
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
