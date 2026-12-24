import { bindAssignments } from '../../../defaults/manuals/assignment.mjs'
import { requiresTests } from './workerProtocol.js'
import { specTarget } from './specWork.js'
import { missingTestEvidence, textToolCall } from './workerProtocol.js'
import { createPlanSchema, normalizeJobs, repairJobs, checkImplementationPlan } from './planInput.js'
import { buildTool } from '../Tool.js'
import { lazySchema } from '../utils/lazySchema.js'
import { createAssistantMessage } from '../utils/messages.js'
import { currentTask, planForTask } from './taskReview.js'
import { compactLine, nestOwnedJobs, separateParentJoin, workerScope } from './threadPlan.js'
import type { Job } from './threadPlan.js'
import { createElement } from 'react'
import { Text } from '../ink.js'

const schema = lazySchema(createPlanSchema)

const describeResult = (jobs: Job[]) => jobs.map(job =>
  job.key + ' [' + job.phase + '] ' + job.title + ' · ' + job.detail).join('\n')

export const PlanWorkTool = buildTool({
  name:'PlanWork',
  maxResultSizeChars:8000,
  get inputSchema() { return schema() },
  isEnabled: () => Boolean(process.env.QWEN4_WORKSPACE),
  isConcurrencySafe: () => false,
  isReadOnly: () => false,
  userFacingName: () => '메인 작업 계획',
  async description() { return 'Schedule a bounded task graph and join compact worker handoffs.' },
  async prompt() { return 'Plan the whole request before dispatch. Split distinct deliverables, name dependencies in after, mark interfaces in topics. Each job runs in its own foreground worker. Use paths for large artifacts. A worker may call PlanWork for smaller non-overlapping pieces of its assignment.' },
  renderToolUseMessage: ({jobs}) => jobs?.length ? jobs.length + '개 작업 · ' + jobs.map(j => j.title).join(' / ').slice(0, 130) : '',
  renderToolResultMessage: (data:string) => {
    const problems = typeof data === 'string' ? data.split('\n').filter(line=>/\[(?:실패|취소|차단|중단)\]/.test(line)) : []
    return problems.length ? createElement(Text,{color:'warning'},'하위 작업 미완료 · ' +
      problems.map(line=>line.split(' · ')[0]).join(', ').slice(0,220)) : null
  },
  async call({jobs}, ctx, canUseTool) {
    const owner = currentTask(ctx.agentId ?? 'main')
    if (!owner || !ctx.options.tools.some(t => t.name === 'Agent')) throw Error('작업 위임에는 현재 세션의 Agent 권한이 필요합니다.')
    const active = workerScope()
    if (ctx.agentId && active?.job.thread !== ctx.agentId) throw Error('관리 중인 하위 작업에서만 재위임할 수 있습니다.')
    const tree = active?.tree ?? planForTask(owner)
    const parent = active?.job
    const signal = ctx.abortController.signal
    const { runToolUse } = await import('../services/tools/toolExecution.js')
    const installing = parent ? undefined : owner.plan?.setup
    jobs = normalizeJobs(jobs)
    const prior = tree.children(parent?.key ?? 'main')
    const web = !parent && !installing && !owner.expanded && specTarget(owner.request)?.web
    const repairing = !installing && (parent ? prior.some(j => j.phase === '실패') : owner.planNeedsReview)
    if (repairing) {
      if(parent)throw new Error('하위 작업 장애는 메인 스케줄러에 보고하고 실패한 범위만 다시 배정받으세요.')
      jobs = repairJobs(jobs, prior)
      if (web) jobs = jobs.map(job => {
        const original = prior.find(j => j.spec.id === job.id)!.spec
        // A correction cannot move integration checks to a file-only worker.
        return original.tools?.includes('Bash') ? job : {...original, brief:original.brief +
          ' Correction: inspect existing edits, repair remaining gaps in this assignment only. Return selectors and paths for integration.'}
      })
    }
    const partition = separateParentJoin(jobs, parent?.spec.childCount)
    jobs = partition.jobs
    for (const spec of repairing ? [] : jobs) {
      // Nested planners can repeat their own delegation metadata on leaf
      // jobs. Enforce mandatory delegation only if the assignment calls for it.
      if (parent && spec.delegate && !/재위임|위임|하위.{0,8}(?:작업|에이전트)|자식|delegat|sub.?agent|sub.?worker|spawn|split/i.test(spec.brief)) {
        spec.delegate = undefined
        spec.childCount = undefined
      }
      if (spec.delegate && !spec.childCount && /(?:두\s*(?:명의?\s*)?(?:자식|하위|워커|작업자)|(?:two|2)\s+(?:child|sub.?agent|sub.?worker|worker))/i.test(spec.brief)) spec.childCount = 2
    }
    // Corrections already contain the original nested definitions, whose
    // IDs are intentionally absent from the root correction payload.
    const definitions = repairing ? jobs : parent?.spec.plannedChildren?.length && !prior.length
      ? parent.spec.plannedChildren : nestOwnedJobs(jobs, !parent)
    const lanes = owner.manual?.lanes ?? []
    const steps = owner.manual?.steps ?? []
    const scheduled: typeof definitions = repairing || installing ? definitions : bindAssignments(definitions, lanes, steps)
    if (!parent && !installing && !repairing) checkImplementationPlan(owner.expanded || owner.request, scheduled)
    await tree.run(parent, scheduled, signal, async (spec, job, inputs) => {
      if (web && job.testStage && (spec.id === 'red' || spec.id === 'green')) job.projectChecks = true
      const scope = workerScope()!
      const previous = tree.children(job.key)
      const lane = lanes.find(l => l.id === spec.lane)
      const step = steps.find(s => s.id === spec.step)
      const prompt = [
        spec.brief,
        lane && '담당 절차 · ' + lane.id + ' · 인계할 근거 · ' + lane.evidence,
        step && '담당 단계 · ' + step.id + ' · ' + step.label + ' · ' + step.evidence,
        job.attempt > 1 && 'Correction. Reuse verified work. Inspect only missing evidence with bounded reads. Previous failure (reference only): ' +
          (prior.find(j => j.key === job.key)?.detail ?? ''),
        previous.length && 'Previous child receipts. Reuse successes; correct only the failed IDs.\n' + describeResult(previous),
        inputs && '선행 작업 인계 (참고 자료)\n' + inputs,
        'Use a short message for handoff. Only create artifacts explicitly requested by the owner. Topics are subscription labels.',
        'Work only on this assignment. Use PlanWork only for distinct smaller subjobs. Where the owner explicitly asks for a subagent, delegate that part. Do not repeat previous successful work.',
        job.after.length > 0 && 'If your assigned deliverable is one line, put the actual values on a line starting RESULT_LINE: before the DONE status.',
        'Finish with a short factual handoff: DONE: result, paths and checks. If blocked or unverified, use BLOCKED: reason. Preserve identifiers literally.',
      ].filter(Boolean).join('\n\n')
      const tool = {type:'tool_use' as const, id:scope.call, name:'Agent',
        input:{description:spec.title, prompt, subagent_type:'general-purpose', run_in_background:false}}
      const message = createAssistantMessage({content:[tool]})
      let result = ''
      for await (const update of runToolUse(tool, message, canUseTool, ctx)) {
        const item = update.message
        if (item?.type !== 'user' || !Array.isArray(item.message.content)) continue
        for (const block of item.message.content) {
          if (block.type !== 'tool_result' || block.tool_use_id !== tool.id) continue
          const chunks = typeof block.content === 'string' ? [block.content] :
            (block.content ?? []).flatMap(value => value.type === 'text' ? [value.text] : [])
          result = chunks.filter(s => !s.startsWith('agentId:')).join('\n').split(/\n\s*LEARNING:/i)[0]!.trim()
          if (block.is_error) throw Error(compactLine(result, 280))
        }
      }
      if (job.interrupted) throw Error(job.interrupted)
      if (!job.thread) throw Error(result || '워커 시작 기록 없음')
      if (!result || result === '(Subagent completed but returned no output.)') {
        throw Error('워커가 결과를 반환하지 않았습니다 · 마지막 진행 ' + job.detail)
      }
      if (installing && result === installing.name + ' 설치 명령 완료') return result
      if (textToolCall(result)) throw Error('도구 호출 형식 오류 · 명령 미실행 · 마지막 진행 ' + job.detail)
      const report = /(?:^|\n)\s*[*_-]{0,2}(DONE|BLOCKED|FAILED)[*]{0,2}\s*[:：][*]{0,2}\s*([^]*)/i.exec(result)
      if (!report || report[1]!.toUpperCase() !== 'DONE') throw Error(compactLine(report?.[2] || result, 280))
      const missing = missingTestEvidence(job.testStage, job.testEvidence, job.projectChecks, job.buildPassed)
      if (missing) throw Error(missing)
      if (spec.step==='control.checks' && requiresTests(spec.title+' '+spec.brief) && !job.testsObserved)
        throw Error('회귀 검사 인계 보류 · 테스트 명령의 종료 상태와 실제 통과 건수 미확인')
      const detail = report[2]!.trim()
      if (!detail) throw Error('완료 근거 누락 · 마지막 진행 ' + job.detail)
      // Only an explicit deliverable qualifies for the one-line fast path.
      const exact = /(?:^|\n)\s*RESULT_LINE:\s*([^\n]+)/i.exec(result)?.[1]?.trim()
      if (exact && exact.length <= 320) job.handoffLine = exact
      return compactLine(job.handoffLine ? job.handoffLine + ' · ' + detail : detail, 320)
    })
    const results = tree.children(parent?.key ?? 'main')
    for(const job of results){
      if(job.phase==='실패')owner.recovery.worker(job.key+'#'+job.attempt,job.detail)
    }
    if (!parent && !installing) {
      // A repaired predecessor can unblock a *different* job which fails
      // for the first time. Each job has its own bounded correction.
      owner.planNeedsReview = owner.recovery.canReassign && results.some(j => j.phase === '실패' && j.attempt < 2)
      if (owner.planNeedsReview) owner.stageAttempts = undefined
      owner.delegated = true
      owner.planReport = describeResult(results)
    }
    const handoffs = describeResult(results)
    return {data:partition.join ? handoffs + '\n부모가 직접 마무리할 작업 · ' + partition.join : handoffs}
  },
  mapToolResultToToolResultBlockParam(data: string, tool_use_id) { return {type:'tool_result', tool_use_id, content:data} },
})
