import {existsSync, realpathSync, statSync} from 'node:fs'
import {join, resolve} from 'node:path'
import type {JobSpec} from './threadPlan.js'

// Only a complete, literal request may take this route. Never discard additional
// constraints, install requests, or a different project layout.
export function specTarget(request: string, root = process.env.QWEN4_WORKSPACE) {
  const match = /^(SPEC-[a-zA-Z0-9_-]{1,94})\s*(?:의\s*)?(?:스펙|명세)?(?:을|를)?\s*구현해\s*(?:줘|주세요)?[.!]?$/.exec(request.trim())
  if (!match || !root) return
  const path = '.moai/specs/' + match[1] + '/spec.md'
  try {
    const base = realpathSync(root)
    const file = join(base,path)
    if (realpathSync(file) !== file || !statSync(file).isFile()) return
    const web = /(?:^|-)homepage(?:-|$)/i.test(match[1]!) &&
      ['package-lock.json','package.json','vitest.config.ts','tests','src/pages/Home.tsx','src/pages/home/components','src/components/layout','src/styles'].every(name=>existsSync(resolve(base,name)))
    return {path,web}
  } catch { return }
}

// An existing React homepage with project tests has separate file owners.
// Workers see the spec through normal Read/Grep tools, not a privileged read.
export function homepageJobs(path: string): JobSpec[] {
  const read = ['Read','Grep','Glob']
  const edit = [...read,'Write','Edit']
  const run = [...edit,'Bash']
  function job(id:string,title:string,after:string[],tools:string[],task:string):JobSpec {
    return {id,title,after,delegate:false,tools,brief:[
      'Project specification: ' + path + '. Use Grep with pattern EARS or Read (limit 100). Existing app and assets must be preserved.',
      task,
      tools.includes('Bash') ? '' : 'No test execution in this assignment. The separate green worker runs all tests and build AFTER styling. Report DONE on completion of your own files. Never wait for or attempt CLI verification.',
      'Use relative paths. Only do your part. Do not explore dependencies. Batch related reads and edits. No installation, unrelated work or report files. Use existing TAG conventions. Finish with DONE: actual paths, results and interfaces, under 280 characters. Do not repeat successful checks.',
    ].join('\n')}
  }
  return [
    job('scope','스펙 인수 조건과 기존 컴포넌트 대응',[],read,
      'Read only the spec, no other files. Stop within three reads, immediately hand off concrete acceptance criteria and source paths, not a promise of a report. Distinguish required behavior from illustrative reference and conditional claims. Do not invent IDs.'),
    job('red','RED 테스트 환경 및 실패 원인 확인',[],run,
      'Start by reading tests/setup.ts and vitest.config.ts. The runner supplies npm test output. If React is undefined across suites, fix the shared setup with a React binding for the entire jsdom context (including imported components), not just test files. Own only vitest.config.ts and tests/. Use Read/Edit; do not investigate node_modules, framework internals, or environment. Fix React is not defined with explicit React imports in TSX or test setup. Load raw CSS via readFileSync if ?raw is empty. Use act for scroll and ensure required consent is checked before form submission. Correct the test harness within 8 turns. Preserve or strengthen all assertions, do not weaken or skip tests. Test actual user actions. Identify genuine product failures by running npm test again. Expected unmet assertions are RED success. Do not implement UI here.'),
    job('shell','헤더·푸터 및 모바일 메뉴 구현',['scope','red'],edit,
      'Own only src/components/layout/. Implement mapped header, navigation, scroll and footer behaviors. Check corresponding tests and keep class names in sync. Preserve accessibility and all routes. Match header class names exactly to the existing CSS including kebab-case. Keep the primary nav and mobile drawer semantic and distinguishable. Report CSS selectors for the styles worker. No CSS edits.'),
    job('sections','홈 화면 주요 섹션과 카드 인터랙션 구현',['scope','red'],edit,
      'Own the hero, service, story and portfolio TSX files under src/pages/home/components/. Leave other files alone. Focus on these four files. Implement the specification mapping including hero, story, card overlays, detail links, portfolio navigation as applicable. Match corresponding tests. Keep existing data, use accessible links and controls. The Home owner handles all reveal hooks; do not attach refs yourself. Provide keyboard-focusable detail CTAs. Use a horizontal portfolio grid with navigation if required. Report selectors. No CSS edits.'),
    job('connect','홈 조립 및 접근성·폼 연동 구현',['scope','red'],edit,
      'Own only src/pages/Home.tsx, subscription form in src/pages/home/components/ and relevant hooks in src/hooks/. Wire mapped sections into the page. Ensure hash routing scrolls local anchors to their target and resets only page routes to the top. Implement scroll reveal on mounted sections centrally in Home via useEffect and IntersectionObserver using [data-reveal] and .is-visible. Never rely on reading ref.current during first render. Ensure visibility with reduced motion or missing API. Verify consent. No remote submission. Report selectors. No CSS edits.'),
    job('style','디자인 토큰과 반응형 스타일 구현',['shell','sections','connect'],edit,
      'Own only src/styles/. Inspect new TSX selectors. Apply mapped visual hierarchy, tokens in global.css, card hover/focus, sticky navigation, responsive grids, integration, reduced motion and all new states. Keep existing styles. Read CSS in chunks under 100 lines. Define required tokens in global.css and consume them on their actual elements. Make sure main.css does not override tablet breakpoints. Ensure visibility by default and on reduced motion. Use [data-reveal] and .is-visible only if wired. Implement hover/focus and a single column below 768px, two at tablet widths.'),
    job('green','GREEN 테스트 통합 및 프로덕션 빌드',['style'],run,
      'Integration owner. Run npm test and npm run build as two separate direct commands. Fix actual failures in source and test harness, rerun both after edits. No pipes or command chains. Never remove, skip, or relax assertions. DONE only with pass count and build exit 0.'),
  ]
}

// Report only receipts observed by the scheduler. A successful unit test and
// build do not imply that an independent browser audit was performed.
export function homepageReceipt(jobs: import('./threadPlan.js').Job[]) {
  const keys = ['scope','red','shell','sections','connect','style','green']
  const ordered = keys.map(id=>jobs.find(j=>j.key==='main/'+id))
  if (ordered.some(j=>!j?.reported || j.phase!=='완료')) return
  const integration = ordered.at(-1)!
  if (!integration.projectChecks || !integration.buildPassed || integration.testEvidence!=='green') return
  const retries = ordered.filter(j=>j!.attempt>1).map(j=>j!.spec.id)
  return [
    '홈페이지 스펙 작업 7/7 인계 완료' + (retries.length?' · 재시도 ' + retries.join(', '):''),
    '스펙 분석과 테스트 환경 확인 → 헤더·푸터, 홈 섹션, 폼 연동 → 반응형 스타일 → 통합 검사',
    'npm test 통과' + (integration.testCount?' · '+integration.testCount+'개':'') + ' · npm run build 성공',
    '브라우저 인수 검사는 별도입니다.',
  ].join('\n')
}
