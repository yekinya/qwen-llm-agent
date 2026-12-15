import { specTarget } from './specWork.js'
import type { Intake } from './prerequisites.js'
import { namedSkills, npmTargets } from './prerequisites.js'

// Match the whole request. Conditions, extra instructions, install sources,
// references to prior turns and free-form requests go through model intake.
const path = /^[\p{L}\d_./-]+\.[a-z\d]{1,10}$/iu
const readEnglish = /^(?:read|compare)\s+(.+)$/i
const readKorean = /^(.+?)(?:을|를)?\s+(?:읽어|비교해)(?:줘|주세요|봐)?$/
const design = /^([a-z\d][\w/-]*(?: [a-z\d][\w/-]*){0,5})\s+스킬(?:을|를)?\s+(?:받아와서|가져와서|설치하고|사용해서|적용해서)\s+(\S+\.html?)(?:\s+이\s+문서)?\s+디자인(?:을)?\s+개선해(?:봐|줘|주세요)?$/i

export function explicitIntake(request: string): Intake | undefined {
  if (request.length > 2048 || /[\r\n]/.test(request)) return
  const text = request.trim().replace(/[.!]$/, '').trimEnd()
  const outcome = request.slice(0, 250)
  const spec = specTarget(text)
  if (spec) return {outcome,skills:[],programs:spec.web ? ['node','npm'] : [],tools:['Read','Edit','Write','Grep','Glob',...(spec.web?['Bash']:[])],sources:[],files:[{path:spec.path,access:'read'}]}
  const packages = npmTargets(text)
  if (packages.length) return {outcome, skills: [], programs: packages.map(n => 'npm:' + n), tools: [], sources: []}
  const installSkill = /^([a-z0-9][\w.-]*)\s+(?:git\s+)?(?:skill|스킬)(?:을|를)?\s*설치(?:해\s*(?:줘|주세요)|하세요)?$/i.exec(text)
  if (installSkill) return {outcome, skills: [installSkill[1]!], programs: [], tools: [], sources: []}
  const read = readEnglish.exec(text) ?? readKorean.exec(text)
  if (read) {
    const paths = read[1]!.split(/\s*,\s*|\s+and\s+|(?:와|과)\s+/i)
    if (paths.length > 12 || !paths.every(p => path.test(p))) return
    const unique = [...new Set(paths)]
    if (unique.some(p => p.length > 1024) || (unique.length < 2 && /^(?:compare)\s|비교해/i.test(text))) return
    return {outcome, skills: [], programs: [], tools: ['Read'], sources: [], readTogether: unique.length > 1,
      files: unique.map(path => ({path, access: 'read'}))}
  }
  const edit = design.exec(text)
  if (edit && edit[2]!.length <= 1024 && path.test(edit[2]!)) {
    const skills = namedSkills(text)
    if (skills.length === 1) return {outcome, skills, programs: [], sources: [],
      files: [{path: edit[2]!, access: 'edit'}], tools: ['Read', 'Edit']}
  }
}
