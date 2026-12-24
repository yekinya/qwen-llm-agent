import { z } from 'zod/v4'
import { buildTool } from '../Tool.js'
import { lazySchema } from '../utils/lazySchema.js'
import { currentTask, publishIntake } from './taskReview.js'
import { emptyPlan, inspectPlan } from './prerequisites.js'

const names = z.array(z.string().min(1).max(100)).max(16)
const schema = lazySchema(() => z.strictObject({
  outcome: z.string().min(1).max(250).describe('Concrete user-requested deliverable'),
  skills: names.describe('Use the exact skill ID requested by the owner. For a spoken Korean name supply its likely original ID as a search hint. Keep requested downloads here even if not yet installed. Never substitute a different skill.'),
  programs: names.describe('Executable names like npm, npx, codex, brew. Use bare names for installed commands. Reserve npm:package for project dependencies. Omit optional validation tools.'),
  projectPackages: z.array(z.object({
    name:z.string().max(100).regex(/^(?:@[a-z0-9_.-]+\/)?[a-z0-9][a-z0-9_.-]*$/),
    role:z.enum(['runtime','dev']),
  })).max(16).optional().describe('Direct npm dependencies required by the requested implementation. Give one name and role per entry. Runtime includes browser renderers. Build tooling is dev. npm resolves transitive dependencies.'),
  readTogether: z.boolean().optional().describe('True only when every listed file is explicitly named by the user, must be read immediately for this task, and can be read independently in any order. Omit for conditional or sequential work.'),
  files: z.array(z.object({path: z.string().max(1024), access: z.enum(['read','edit','write'])})).max(12).optional().describe('User-specified files and intended access for checking workspace and permission rules.'),
  tools: names.describe('Required execution tools, e.g. Read and Edit'),
  sources: z.array(z.object({name: z.string(), path: z.string()})).max(8).describe('Only an exact existing source directory or GitHub repository URL supplied by the owner. Never infer a path or use the desired destination as a source. Use [] to discover installed local copies and catalog sources.'),
}))
export const PrepareTaskTool = buildTool({
  name: 'PrepareTask',
  maxResultSizeChars: 3500,
  isEnabled: () => Boolean(process.env.QWEN4_AGENT_CONTEXT),
  isReadOnly: () => true,
  isConcurrencySafe: () => false,
  userFacingName: () => '작업 조건 확인',
  async description() { return 'Verify task prerequisites before delegation' },
  async prompt() { return 'Use the relevant workflow cards. Map each deliverable to its required feature and verification. Check the current registry before installing. List requested skills by exact ID. Service plugins are separate from skills and executables. For L2 connections plan host preparation, owner sign-in and consent, then host token exchange, scope check, encrypted storage and service verification. Only the local owner may initiate /life connect ID. Continue independent steps. Include each explicitly requested installation. Omit optional tools and never grant access.' },
  get inputSchema() { return schema() },
  renderToolUseMessage: ({outcome}) => outcome,
  async call(input, ctx) {
    const task = currentTask(ctx.agentId ?? 'main')
    if (!task || task.id !== 'main' || task.plan) throw new Error('메인 작업 진입 단계에서만 실행됩니다.')
    const plan = emptyPlan(input)
    await inspectPlan(plan, task.request, ctx)
    task.plan = plan
    publishIntake(task, !ctx.options.tools.some(t => t.name === 'Agent'))
    return {data: [...plan.evidence, plan.blocker || (plan.setup ? '설치 단계 · ' + plan.setup.name : '준비 완료')].join('\n')}
  },
  mapToolResultToToolResultBlockParam(data: string, id) { return {type: 'tool_result', tool_use_id: id, content: data} },
})
