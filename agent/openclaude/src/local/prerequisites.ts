import { missingProjectPackages, restoreCommand, restoreName } from './projectRestore.js'
import { candidates, catalogError, catalogOperations, installCommand, normalizeInstallText, type Candidate } from './catalog.js'
import { catalogChoice, dependencyChoice, githubRepo, selectChoice, sourceChoice, type InstallChoice } from './installChoice.js'
import { projectDependencies, type ProjectPackage } from './projectDependencies.js'
import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter, isAbsolute, join, relative, resolve } from 'node:path'
import type { ToolUseContext } from '../Tool.js'

export type Intake = {
  outcome: string
  skills: string[]
  programs: string[] // npm:name checks the project package, a bare name checks an executable.
  projectPackages?: ProjectPackage[]
  readTogether?: boolean
  files?: {path: string; access: 'read' | 'edit' | 'write'}[]
  tools: string[]
  sources: { name: string; path: string }[]
}
export type Setup = { name: string; tool: string; input: Record<string, string> }
export type Prerequisites = {
  input: Intake
  skills: string[]
  evidence: string[]
  tried: Set<string>
  choice?: InstallChoice
  confirmed: Set<string>
  approvedDependencies: Set<string>
  skipped: Set<string>
  ownerSources: Map<string, string>
  skillRequests: Set<string>
  gitSkills: Set<string>
  repositories: Map<string,string>
  rechecked: Set<string>
  selectedCatalog: Map<string, Candidate>
  discoveries: Map<string, Awaited<ReturnType<typeof candidates>>>
  setup?: Setup
  blocker?: string
  refresh?: boolean
}

const key = (s: string) => s.trim().toLowerCase().replace(/[\s/_]+/g, '-')
const inside = (root: string, path: string) => {
  const rel = relative(root, path)
  return rel !== '..' && !rel.startsWith('../') && !isAbsolute(rel)
}
const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'"

// Pin an explicitly named skill before the model can propose a substitute.
// Other word orders and languages are handled by the structured main-thread intake.
export function namedSkills(request: string): string[] {
  request=withoutCheckout(request)
  const result = []
  for (const hit of request.matchAll(/(?:^|[\s"'‘“`])([a-zA-Z0-9][\w:/-]*(?:[ \t]+[a-zA-Z0-9][\w/-]*){0,5})["'’”`]?(?:이?란|이?라는)?\s*스킬(?:을|를|로|로써|로서)?\s*(?:(?:찾아서?|검색해서?)\s*)?(?:다운\s*받아|다운로드|받아|가져|설치|적용|써|쓰|사용|이용|활용)|(?:install|use|apply|download|fetch)\s+(?:the\s+)?[`"']?([\w:/-]+(?:[ \t]+[\w/-]+){0,3}?)[`"']?\s+skill\b/gi)) {
    result.push(key(hit[1] || hit[2]))
  }
  for (const hit of request.matchAll(/(?:^|[\s"`])([a-z0-9][\w./-]*)\s+(?:git\s+)?skill(?:을|를)?\s*(?:(?:찾아서?|검색해서?)\s*)?(?:설치|다운\s*받아|다운로드|받아|가져|사용|활용)/gi)) result.push(key(hit[1]!))
  return [...new Set(result)]
}

// Only the entire, unambiguous project-local command authorizes every listed package.
export function npmTargets(request: string): string[] {
  const m = /^npm\s+(?:install|i|add)\s+(?:(?:--save-dev|-D)\s+)?(.+)$/i.exec(request.trim())
  if (!m) return []
  const names = m[1]!.trim().split(/\s+/)
  return names.length <= 16 && names.every(n => /^(?:@[a-z0-9_.-]+\/)?[a-z0-9][a-z0-9_.-]*$/.test(n)) ? [...new Set(names)] : []
}

export function namedPrograms(request: string): string[] {
  const programs = new Set(npmTargets(request).map(n => 'npm:' + n))
  for (const match of request.matchAll(/([a-zA-Z0-9@][\w@./-]*)\s*(프로그램|패키지|실행파일|CLI)(?:을|를)?\s*(?:설치|다운로드)|\bnpm\s+(?:install|add|i)\s+(?:-[\w-]+\s+)*((?:@[\w.-]+\/)?[\w.-]+)/gi)) {
    const name = match[3] || match[1]
    if (installRequested(request, name)) programs.add((match[3] ? 'npm:' : '') + name)
  }
  return [...programs]
}

function packageExecutable(root: string, name: string, row?: Candidate): string | undefined {
  const pkg = row?.name ?? name
  if (!/^(?:@[a-z0-9_.-]+\/)?[a-z0-9][a-z0-9_.-]*$/i.test(pkg)) return
  const prefix = row?.kind === 'npx' ? join(root, '.agent/cli/catalog/tools', row.id) : root
  try {
    const dir = realpathSync(join(prefix, 'node_modules', pkg))
    const manifest = realpathSync(join(dir, 'package.json'))
    if (!inside(realpathSync(root), dir) || !inside(dir, manifest)) return
    const meta = JSON.parse(readFileSync(manifest, 'utf8'))
    if (meta.name !== pkg || (row && meta.version !== row.ref)) return
    const bins = typeof meta.bin === 'string' ? {[pkg.split('/').pop()!]:meta.bin} : meta.bin ?? {}
    for (const [bin, file] of Object.entries(bins)) {
      if (!/^[\w.+-]+$/.test(bin) || typeof file !== 'string') continue
      try {
        const link = join(prefix, 'node_modules/.bin', bin)
        const target = realpathSync(join(dir, file))
        if (!inside(dir, target) || realpathSync(link) !== target || !statSync(target).isFile()) continue
        accessSync(target, constants.X_OK)
        return link
      } catch { continue }
    }
  } catch {}
}

export function resolveProgram(name: string, root: string, row?: Candidate, denied?: string[]): string | undefined {
  if (name.startsWith('npm:')) {
    const pkg = name.slice(4)
    if (!/^(?:@[a-z0-9_.-]+\/)?[a-z0-9][a-z0-9_.-]*$/i.test(pkg)) return
    const dir = join(root, 'node_modules', pkg)
    try {
      const manifest = realpathSync(join(dir, 'package.json'))
      if (inside(root, manifest)) return manifest
    } catch {}
    try {
      const entry = createRequire(join(root, 'package.json')).resolve(pkg)
      if (isAbsolute(entry) && inside(root, entry)) return entry
    } catch {}
    return
  }
  if (!/^[\w.+-]+$/.test(name)) return packageExecutable(root, name, row)
  for (const dir of [join(root, 'node_modules/.bin'), join(root, '.venv/bin'), ...(process.env.PATH || '').split(delimiter).filter(Boolean)]) {
    const cmd = join(dir, name)
    try {
      if (!statSync(cmd).isFile()) continue
      accessSync(cmd, constants.X_OK)
      return cmd
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'EACCES' || code === 'EPERM') denied?.push(cmd)
    }
  }
  return packageExecutable(root, name, row)
}

// Associate the install verb with its named object. A request to install A
// and then inspect B does not authorize installing B.
function withoutCheckout(request:string) {
  return request.replace(/((?:스킬|skill)(?:을|를|은|는)?\s+)(?:깃|git)\s*(?:체크\s*아웃|checkout|clone)?(?:으로|로)?\s+(?=설치)/gi,'$1')
}
export function installRequested(request: string, name: string): boolean {
  request=withoutCheckout(request)
  if (npmTargets(request).includes(name.replace(/^npm:/, ''))) return true
  const words = name.replace(/^npm:/, '').toLowerCase().split(/[\s/_-]+/).filter(Boolean)
  if (!words.length) return false
  const literal = words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s/_-]+')
  const noun = '(?:이?란|이?라는)?(?:\\s*(?:git\\s+)?(?:스킬|프로그램|도구|패키지|플러그인|skill|package|program))?'
  const verb = '(?:(?:찾아서?|검색해서?)\\s*)?(?:(?:설치|다운로드)\\s*(?:해|하자|하고|하라|하여|(?:한\\s*)?(?:후|뒤)|부터|하세요|$)|다운\\s*받아(?:서|와|\\s*(?:줘|주세요|$))|받아(?:와|서)|가져(?:와|오)|install|download|fetch)'
  const target = '(?:^|[^a-z0-9_.-])' + literal + '(?![a-z0-9_.-])'
  return normalizeInstallText(request).split(/(?:[,;!?\n]|\.(?:\s|$)|하지만|대신|\bbut\b)/i).some(clause => {
    if (/(?:설치|다운\s*받|다운로드).*(?:진행하지\s*못|멈춰|멈췄|실패|되지\s*않|안\s*되|해도\s*되|해야\s*하나|했는데)/.test(clause)) return false
    if (/(?:설치|다운로드)\s*(?:하지|금지|없이)|(?:do not|don't|without|never)\s+(?:install|download)|설치\s*(?:여부|돼|되어|됐|방법|했|한적|요청은)|(?:왜|누가).*설치|\b(?:installed|why|whether|instead of)\b|(?:don.t|never)\s+npm|\bhow\s+(?:do|can|to)\b/i.test(clause)) return false
    if (/\b(?:do not|don't|never)\b|(?:설치|다운로드|다운\s*받)\s*(?:해도|해선|받지|지\s*마|아도|는\s*법)|(?:어떻게|왜|누가).*(?:설치|다운\s*받)/i.test(clause)) return false
    return new RegExp(target + '[`"\']?' + noun + '(?:을|를|은|는)?\\s*' + verb, 'i').test(clause) ||
      new RegExp('\\b(?:install|download|fetch|add)\\s+(?:(?:--?[\\w-]+|the|skill|package)\\s+)*[`"\']?' + literal + '(?![a-z0-9_.-])', 'i').test(clause)
  })
}

export function emptyPlan(input: Intake): Prerequisites {
  return {input, skills: [], evidence: [], tried: new Set(), confirmed: new Set(), approvedDependencies: new Set(), skipped: new Set(), ownerSources: new Map(), skillRequests: new Set(), gitSkills:new Set(), repositories:new Map(), rechecked:new Set(), selectedCatalog: new Map(), discoveries:new Map()}
}

// A transliterated name is a search hint only. A model-supplied ID is not
// evidence that the owner chose that repository.
function spokenSkill(request: string, names: string[]) {
  if (names.length !== 1 || !/^[a-z0-9][a-z0-9._-]{0,99}$/.test(names[0]!)) return
  const labels = [...request.normalize('NFC').matchAll(/(?:^|\s)([가-힣][가-힣0-9-]{1,39}?)(?:이?란|이?라는)?\s+스킬(?=[을를은는\s]|$)/g)]
  const label = labels[0]?.[1]
  if (labels.length === 1 && label && installRequested(request.normalize('NFC'), label)) return label
}

export async function inspectPlan(plan: Prerequisites, request: string, ctx: ToolUseContext) {
  const { getSkillToolCommands, getMcpSkillCommands, clearCommandsCache } = await import('../commands.js')
  const { getDenyRuleForTool, getAskRuleForTool, checkRuleBasedPermissions } = await import('../utils/permissions/permissions.js')
  const root = realpathSync(process.env.QWEN4_WORKSPACE!)
  const {toolPermissionContext: permissions, mcp} = ctx.getAppState()
  const available = ctx.options.tools
  if (plan.refresh) {
    clearCommandsCache()
    // An owner answer also sets refresh. Only invalidate the installed
    // target's local miss, never repeat a remote search after a prompt.
    if (plan.setup && plan.tried.has(plan.setup.name))
      plan.discoveries.delete('skill/local/'+plan.setup.name)
  }
  plan.refresh = false
  plan.choice = undefined
  plan.setup = undefined
  plan.blocker = undefined
  plan.skills = []
  plan.evidence = ['권한 모드 · ' + permissions.mode]
  const pinned = namedSkills(request)
  if (pinned.length) {
    plan.input.outcome = request.slice(0, 250)
    plan.input.skills = pinned
  }
  const skills = pinned.length ? pinned : [...new Set(plan.input.skills.map(key))]
  const spoken = !pinned.length ? spokenSkill(request, skills) : undefined
  const installer = process.env.QWEN4_SKILL_INSTALLER
  const commands = skills.length ? [...await getSkillToolCommands(root), ...getMcpSkillCommands(mcp.commands)] : []
  const blockers: string[] = []
  let pending: InstallChoice | undefined
  const installs: Setup[] = []
  const unresolved = (name: string, reason: string, localSource = false, canDiscover = localSource) => {
    pending ??= sourceChoice(name, reason, localSource, canDiscover, localSource && !installRequested(request, name))
  }
  const lookup = async (name: string, scope: string, method?:string) => {
    const cacheKey = [scope,method,name].filter(Boolean).join('/')
    let result = plan.discoveries.get(cacheKey)
    if (!result) {
      try { result = await candidates(name, method?[scope,method]:[scope], ctx.abortController.signal) }
      catch (err) { result = {rows:[], selected:null, warnings:[catalogError(err)]} }
      plan.discoveries.set(cacheKey, result)
    }
    return result
  }
  const selectFromCatalog = async (name: string, scope: string, selectionKey: string, alias?: string,
    git?:{repo?:string; alternatives:Candidate[]; confirm:boolean}) => {
    const saved = plan.selectedCatalog.get(selectionKey)
    if (saved) return saved
    const result = await lookup(git?.repo?git.repo+'#'+name:name, scope, git?'git':undefined)
    const rows = scope === 'npm' ? result.rows.filter(r => r.name === name && r.kind === 'npm') :
      scope === 'skill' ? result.rows.filter(r => r.kind === 'skill' && r.name === name) : result.rows
    const row = alias || git?.confirm || (scope === 'skill' && rows.length !== 1) ? undefined : rows.find(r => r.id === result.selected)
    if (row) {
      plan.selectedCatalog.set(selectionKey, row)
      plan.evidence.push(name + ' 카탈로그 확인 · ' + row.display)
    } else if (rows.length) {
      pending ??= catalogChoice(alias ? alias + ' → ' + name : name, selectionKey, rows, Boolean(alias))
    } else if (git?.alternatives.length) {
      pending ??= catalogChoice(name,selectionKey,git.alternatives,false,true)
    } else {
      const warnings=result.warnings.filter(w=>scope!=='skill'||!w.startsWith('웹 검색 참고 링크')).slice(0,2)
      const message=[git?.repo?git.repo+'에서 이름이 일치하는 SKILL.md를 확인하지 못했습니다.':'카탈로그에서 설치할 원본을 확인하지 못했습니다.', ...warnings].join('\n')
      if(scope==='skill'&&plan.rechecked.has(name))blockers.push('오너 조치 · '+name+' · '+message+' 검증 가능한 저장소 URL이나 새 로컬 원본이 필요합니다.')
      else unresolved(name, message, scope === 'skill', false)
    }
    return row
  }
  const queueCatalog = async (name: string, row: Candidate, saveDev = false) => {
    const bash = available.find(t => t.name === 'Bash')
    if (bash) for (const command of catalogOperations(row, saveDev)) {
      const rule = await checkRuleBasedPermissions(bash, {command}, ctx)
      if (rule?.behavior === 'deny' || rule?.behavior === 'ask') {
        blockers.push(rule.behavior === 'deny' ? '설치 권한 거절 · ' + command :
          '셸 승인 필요 · /catalog install ' + row.id + (saveDev ? ' --save-dev' : '') + ' 실행 후 작업을 계속하세요.')
        return
      }
    }
    installs.push({name, tool:'Bash', input:{command:installCommand(row.id, saveDev)}})
    plan.confirmed.add(name)
  }
  for (const name of skills) {
    if (plan.skipped.has(name)) { plan.evidence.push('스킬 ' + name + ' 생략 · 설치 없이 진행'); continue }
    let selected = plan.selectedCatalog.get(name)
    const wanted = selected?.name ?? name
    const matches = commands.filter(c => key(c.name) === wanted || c.aliases?.some(a => key(a) === wanted))
    if (matches.length === 1) {
      plan.skills.push(matches[0]!.name)
      plan.evidence.push('스킬 ' + matches[0]!.name + ' 등록 확인')
      continue
    }
    if (matches.length) { blockers.push(name + ' 등록 이름이 중복됩니다.'); continue }
    const ownerSource = plan.ownerSources.get(name)
    const source = ownerSource ?? (plan.skillRequests.has(name) ? undefined : plan.input.sources.find(s =>
      key(s.name) === name && s.path && request.includes(s.path) &&
      (s.path !== '.' && s.path !== name || existsSync(join(root, s.path, 'SKILL.md'))))?.path)
    plan.evidence.push('스킬 ' + name + ' 미등록')
    if (plan.skipped.has(name)) continue
    const requested = plan.skillRequests.has(name) || installRequested(request, name)
    const repo=plan.repositories.get(name)??(source?githubRepo(source):undefined)
    const git=Boolean(repo||plan.gitSkills.has(name)||(!source&&skills.length===1&&
      (requested||/^(?:깃|git)\s*(?:체크\s*아웃|checkout|clone)\s*설치[.!]?$/i.test(request.trim()))&&
      /(?:깃|git)\s*(?:체크\s*아웃|checkout|clone|skill|(?:으로|로)\s*설치)/i.test(request)))
    if(!selected&&(!source||repo)&&process.env.QWEN4_AGENT_DIR){
      const local=await lookup(name,'skill','local')
      const rows=local.rows.filter(r=>r.local&&r.kind==='skill'&&r.name===name)
      if(rows.length)plan.evidence.push('로컬 스킬 확인 · '+rows.map(r=>r.origin).join(', '))
      if(local.warnings.length)plan.evidence.push('로컬 스킬 확인 · '+local.warnings[0])
      if(git){
        // A checkout request must never be silently downgraded to copying a folder.
        plan.gitSkills.add(name)
        selected=await selectFromCatalog(name,'skill',name,spoken,{repo,alternatives:rows,confirm:!requested})
        if(!selected)continue
      }else if(rows.length){
        if(!requested||spoken||rows.length!==1){
          pending??=catalogChoice(spoken?spoken+' → '+name:name,name,rows,Boolean(spoken))
          continue
        }
        selected=rows[0]
        plan.selectedCatalog.set(name,selected!)
      }
    }
    if (!selected && !ownerSource && !requested && !spoken) { unresolved(name, '미등록 스킬입니다. 외부 설치를 원하면 검색 후 설치를 선택하세요.', true); continue }
    if (requested && !selected && (!source || /^https?:/.test(source)) && installer && available.some(t=>t.name===installer)) {
      installs.push({name, tool: installer, input: {name}})
      continue
    }
    if (!selected && !source && process.env.QWEN4_CATALOG_ENDPOINT) {
      selected = await selectFromCatalog(name, 'skill', name, requested ? undefined : spoken)
      if (!selected) continue
    }
    if (selected && !ownerSource) {
      await queueCatalog(name, selected)
      continue
    }
    if (!source || (!ownerSource && !requested)) {
      unresolved(name, '프로젝트 안의 설치 원본 또는 등록된 MCP 설치 도구가 필요합니다.', true, false)
      continue
    }
    try {
      const path = realpathSync(resolve(root, source))
      if (!inside(root, path) || !statSync(join(path, 'SKILL.md')).isFile()) throw Error()
      const script = join(process.env.QWEN4_AGENT_DIR!, 'catalog/install-skill.py')
      installs.push({name, tool: 'Bash', input: {command: ['/usr/bin/python3', '-IB', script, name, path].map(quote).join(' ')}})
    } catch { unresolved(name, '프로젝트 안에서 해당 SKILL.md를 찾을 수 없습니다.', true) }
  }
  const projectPackages = plan.input.projectPackages ?? []
  // A global command can be proposed as npm:<name> during intake. Only
  // project dependency requests require the package under node_modules.
  const programsFromInput = plan.input.programs.map(name => {
    if (!name.startsWith('npm:')) return name
    const command = name.slice(4)
    if (projectPackages.some(p => p.name === command) || installRequested(request, command)) return name
    if (!/^[\w.+-]+$/.test(command) || !resolveProgram(command, root)) return name
    const literal = command.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const usage = new RegExp('(?:^|[\\s`])' + literal + '(?=\\s+(?:--|CLI|명령|실행|버전)|(?:을|를|의)?\\s*(?:실행|버전))', 'i')
    return usage.test(request) ? command : name
  })
  const dependencies = projectDependencies(request, programsFromInput, projectPackages)
  const programs = new Set([...dependencies.keys()].map(name => 'npm:' + name))
  for (const {name} of projectPackages) programs.add('npm:' + name)
  for (const name of programsFromInput) if (!programs.has('npm:' + name)) programs.add(name)
  for (const name of namedPrograms(request)) if (!programs.has('npm:' + name)) programs.add(name)
  const restore = missingProjectPackages(root, request)
  if (restore.length) {
    plan.evidence.push('프로젝트 테스트 의존성 누락 · ' + restore.join(', '))
    if (plan.tried.has(restoreName)) blockers.push('프로젝트 의존성 설치 후에도 누락 · ' + restore.join(', '))
    else if (!resolveProgram('npm', root)) blockers.push('프로젝트 의존성 복원에 npm이 필요합니다.')
    else if (restore.every(name => plan.approvedDependencies.has(name))) {
      plan.confirmed.add(restoreName)
      installs.push({name:restoreName, tool:'Bash', input:{command:restoreCommand}})
    } else {
      const choice = dependencyChoice(restore)
      choice.question.question = '테스트에 필요한 패키지가 없습니다. package.json 기준으로 프로젝트 의존성을 복원할까요? · ' + restore.join(', ')
      choice.question.options[0]!.description = 'npm install 한 번으로 개발 의존성을 포함해 복원합니다. 설치 스크립트를 끄고 package-lock.json을 갱신할 수 있습니다.'
      pending ??= choice
    }
  }
  const missingConsent: string[] = []
  const manifestPath = join(root, 'package.json')
  let manifest: {dependencies?: Record<string,string>; devDependencies?: Record<string,string>} = {}
  if (existsSync(manifestPath) && [...programs].some(n => n.startsWith('npm:'))) {
    try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) ?? {} }
    catch { blockers.push('프로젝트 package.json을 읽을 수 없습니다.') }
  }
  for (const name of programs) {
    if (restore.includes(name)) continue
    const selectionKey = 'program/' + name
    const pkg = name.replace(/^npm:/, '')
    const npm = name.startsWith('npm:')
    const dependency = npm && (dependencies.has(pkg) || plan.approvedDependencies.has(name))
    const authorized = dependency || installRequested(request, pkg)
    const declared = Object.hasOwn(manifest.dependencies ?? {}, pkg) || Object.hasOwn(manifest.devDependencies ?? {}, pkg)
    const denied: string[] = []
    const found = !npm || !authorized || declared ? resolveProgram(name, root, plan.selectedCatalog.get(selectionKey), denied) : undefined
    if (!found && denied.length && !plan.skipped.has(name)) {
      blockers.push(name + ' 실행 권한을 확인하세요 · ' + denied[0])
      continue
    }
    plan.evidence.push(name + (found ? ' 확인 · ' + found : npm ? ' 프로젝트 패키지 미확인' : ' 현재 PATH에서 실행 파일을 찾을 수 없음'))
    if (found || plan.skipped.has(name)) continue
    const saveDev = npm && (/(?:^|\s)(?:--save-dev|-D)(?:\s|$)/.test(request) ||
      (declared ? Object.hasOwn(manifest.devDependencies ?? {}, pkg) :
        (dependencies.get(pkg) ?? projectPackages.find(p => p.name === pkg)?.role) === 'dev'))
    if (!npm && process.env.QWEN4_PROGRAM_INSTALLER && installRequested(request, pkg)) {
      installs.push({name, tool:process.env.QWEN4_PROGRAM_INSTALLER, input:{name:pkg}})
      continue
    }
    if (process.env.QWEN4_CATALOG_ENDPOINT && authorized) {
      const row = await selectFromCatalog(pkg, npm ? 'npm' : 'program', selectionKey)
      if (row?.kind === 'brew') blockers.push('Homebrew 설치는 Mac 터미널에서 진행하세요 · qwen catalog install ' + row.id)
      else if (row) await queueCatalog(name, row, saveDev)
      continue
    }
    if (name.startsWith('npm:') && /^(?:@[a-z0-9_.-]+\/)?[a-z0-9][a-z0-9_.-]*$/.test(pkg) &&
        authorized && existsSync(manifestPath) && resolveProgram('npm', root)) {
      plan.confirmed.add(name)
      installs.push({name, tool: 'Bash', input: {command: 'npm install --ignore-scripts --prefer-offline --fetch-retries=0 --fetch-timeout=5000 ' + (saveDev ? '--save-dev ' : '') + '-- ' + quote(pkg)}})
    } else if (process.env.QWEN4_PROGRAM_INSTALLER && installRequested(request, pkg)) {
      installs.push({name, tool: process.env.QWEN4_PROGRAM_INSTALLER, input: {name: pkg}})
    } else if (npm && !authorized) missingConsent.push(name)
    else unresolved(name, '현재 PATH에서 실행 파일을 찾을 수 없습니다. 명령 이름과 설치 경로를 확인하세요.')
  }
  const fileInputs = (plan.input.files || []).map(file => {
    const file_path = resolve(root, file.path)
    return file.access === 'write' ? {name: 'Write', input: { file_path, content: '' }} :
      file.access === 'edit' ? {name: 'Edit', input: {file_path, old_string: 'before', new_string: 'after'}} :
      {name: 'Read', input: {file_path}}
  })
  const {validateQwenWorkspace} = await import('../services/tools/qwenWorkspace.js')
  const probes = [...fileInputs, ...plan.skills.map(skill => ({name: 'Skill', input: {skill}}))]
  const toolNames = new Set([...plan.input.tools, ...probes.map(p => p.name), ...(skills.length ? ['Skill'] : []), ...(installs.length ? ['Agent', ...installs.map(s => s.tool)] : [])])
  for (const name of toolNames) {
    const tool = available.find(t => t.name === name)
    if (!tool || getDenyRuleForTool(permissions, tool)) { blockers.push(name + ' 도구 사용 불가'); continue }
    plan.evidence.push(name + (getAskRuleForTool(permissions, tool) ? ' · 호출 시 승인 필요' : ' · 사용 가능, 호출 인자별 권한 적용'))
  }
  for (const probe of probes) {
    const tool = available.find(t => t.name === probe.name)
    if (!tool) continue
    const target = 'file_path' in probe.input ? probe.input.file_path : probe.input.skill
    const scope = 'file_path' in probe.input && validateQwenWorkspace(probe.name, probe.input)
    if (scope && !scope.result) { blockers.push(target + ' · 작업 폴더 경계 밖'); continue }
    const rule = await checkRuleBasedPermissions(tool, probe.input, ctx)
    if (rule?.behavior === 'deny') blockers.push(target + ' · ' + probe.name + ' 거절')
    else plan.evidence.push(target + ' · ' + probe.name + (rule?.behavior === 'ask' ? ' 승인 필요' : ' 규칙 확인'))
  }
  if (installs.length && permissions.mode === 'plan') blockers.push('계획 모드에서 설치를 실행할 수 없습니다.')
  const setup = installs[0]
  if (!blockers.length && setup) {
    if (plan.tried.has(setup.name)) blockers.push(setup.name + ' 설치 후 등록·실행을 확인하지 못했습니다. 설치 결과를 확인하세요.')
    else {
      const tool = available.find(t => t.name === setup.tool)!
      const rule = await checkRuleBasedPermissions(tool, setup.input, ctx)
      if (rule?.behavior === 'deny') blockers.push(setup.name + ' 설치 명령이 권한 규칙에서 거절되었습니다.')
      else {
        plan.setup = setup
        plan.evidence.push(setup.name + (rule?.behavior === 'ask' ? ' · 설치 시 승인 필요' : ' · 설치 위임 후 재확인'))
      }
    }
  }
  const unconfirmed = installs.map(s => s.name).filter(name => !plan.confirmed.has(name))
  if (!blockers.length && unconfirmed.length && !ctx.options.isNonInteractiveSession)
    plan.choice = selectChoice(unconfirmed)
  if (!blockers.length && !setup) {
    plan.choice = pending ?? (missingConsent.length ? dependencyChoice(missingConsent) : undefined)
    if (plan.choice) blockers.push(plan.choice.question.question)
  }
  if (blockers.length) plan.blocker = [...new Set(blockers)].join('\n')
}
