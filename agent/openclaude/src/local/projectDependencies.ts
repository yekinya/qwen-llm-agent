// Only npm packages tied to the owner's implementation request are implicit installs.
// The model can propose other tools, but their presence in intake grants no permission.
const packageName = /^(?:@[a-z0-9_.-]+\/)?[a-z0-9][a-z0-9_.-]*$/
const implementation = /만들|제작|구현|개발|구축|재작성|적용해|추가해|생성해|\b(?:create|build|implement|develop|rebuild|integrate)\b/i
const informative = /방법|무엇|설명|알려|어떻게|계획만|확인만|여부|\b(?:how|explain|whether|plan only)\b/i
const noLocalInstall = /설치\s*(?:하지|없이|금지)|설치하지|(?:쓰|사용하|이용하|적용하)지\s*(?:마|말)|대신|말고|\b(?:cdn|without|never|instead|do not|don't)\b/i
const devTools = new Set(['vite', 'webpack', 'rollup', 'esbuild', 'typescript', 'parcel'])
export type DependencyRole = 'runtime' | 'dev'
export type ProjectPackage = { name: string; role: DependencyRole }

export function projectDependencies(request: string, programs: string[], packages: ProjectPackage[] = []): Map<string, DependencyRole> {
  const deps = new Map<string, DependencyRole>()
  const clauses = request.split(/[\n;!?]|\.(?:\s|$)/).map(s => s.trim()).filter(Boolean)
  if (!clauses.some(s => implementation.test(s) && !informative.test(s)) ||
      /\b(?:pnpm|yarn|bun|cdn)\b|(?:패키지|추가|로컬|npm)\s*설치(?:를)?\s*(?:없이|금지|하지)|\bwithout installing\b/i.test(request) ||
      clauses.some(s => /^(?:(?:아무것도|아무거나|별도로)\s*)?설치(?:는|를)?\s*(?:하지|금지)|^(?:do not|don't|never) install (?:anything|packages|dependencies)\b/i.test(s))) return deps
  const roles = new Map(packages.map(p => [p.name, p.role]))
  const names = new Set([...roles.keys(), ...programs.filter(p => p.startsWith('npm:')).map(p => p.slice(4)), 'react', 'vite'])
  const browser = /홈페이지|웹사이트|페이지|대시보드|브라우저|\b(?:website|homepage|page|dashboard|browser|web\s+app)\b/i.test(request)
  for (const name of names) {
    if (!packageName.test(name)) continue
    const literal = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const mention = new RegExp('(?:^|[^a-z0-9@./_-])' + literal + '(?![a-z0-9./_-])', 'i')
    const relevant = clauses.filter(clause => mention.test(clause))
    if (relevant.some(s => noLocalInstall.test(s) || informative.test(s))) continue
    if (!relevant.some(s => implementation.test(s) || /이용|사용|활용|적용|기반|으로|\b(?:with|using|use)\b/i.test(s))) continue
    deps.set(name, roles.get(name) ?? (devTools.has(name) ? 'dev' : 'runtime'))
    if (name === 'react' && browser && !/react[- ]native/i.test(request) &&
        !clauses.some(s => /react-dom/i.test(s) && noLocalInstall.test(s))) deps.set('react-dom', 'runtime')
  }
  // Stable ordering also applies when the model listed the bundler first.
  return new Map([...deps].sort(([a, ar], [b, br]) =>
    Number(ar === 'dev') - Number(br === 'dev') || Number(b === 'react') - Number(a === 'react')))
}
