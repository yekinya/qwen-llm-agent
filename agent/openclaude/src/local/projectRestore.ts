import {existsSync, readFileSync, realpathSync} from 'node:fs'
import {join} from 'node:path'

export const restoreCommand = 'npm install --include=dev --ignore-scripts --no-audit --no-fund --prefer-online --fetch-retries=1 --fetch-timeout=15000'
export const restoreName = 'npm 프로젝트 의존성'

export function allowsTestSetup(request: string) {
  if (/설치.{0,5}(?:하지|금지|없이|말고)|분석만|계획만|확인만|설명만|\b(?:without|never|don't|do not|no install|read.only|pnpm|yarn|bun)\b/i.test(request)) return false
  const tests = /(?:프로젝트|전체|단위|통합|회귀|기존|프론트엔드)\s*테스트(?:를)?\s*(?:실행|돌려|해\s*줘)|^테스트(?:를)?\s*(?:실행|돌려)|\b(?:npm (?:run )?(?:test|build)|run (?:the )?(?:project )?tests|vitest run)\b/i
  const project = /(?:\bSPEC-[\w-]+|프로젝트|홈페이지|웹\s*(?:앱|사이트)|프론트엔드|리액트|\b(?:react|vite|website|frontend|project)\b)/i
  const implement = /(?:구현|개발|제작|빌드)(?:해|하|을\s*(?:시작|진행)|\s*$)|\b(?:implement|develop|build)\b/i
  return tests.test(request.trim()) || request.split(/[\n.!?]/).some(s => project.test(s) && implement.test(s) && !/(?:구현|빌드)\s*(?:방법|가이드|여부)|어떻게|설명|\bhow to\b/i.test(s))
}

// A project restore has no package arguments. Keep declared ranges and the
// lockfile, and ask about the entire missing set before scheduling one command.
export function missingProjectPackages(root: string, request: string): string[] {
  if (!allowsTestSetup(request) || !existsSync(join(root,'package-lock.json')) ||
      ['yarn.lock','pnpm-lock.yaml','bun.lock','bun.lockb'].some(file=>existsSync(join(root,file)))) return []
  try {
    const path = join(root,'package.json')
    if (realpathSync(path) !== path) return []
    const pkg = JSON.parse(readFileSync(path,'utf8'))
    if (pkg.packageManager && !/^npm@/.test(pkg.packageManager)) return []
    if (!pkg.scripts?.test || !/\b(?:vitest|jest|mocha|node --test)\b/.test(pkg.scripts.test)) return []
    const deps = {...pkg.dependencies, ...pkg.devDependencies}
    return Object.keys(deps).filter(name => /^(?:@[\w.-]+\/)?[a-z0-9][\w.-]*$/i.test(name) &&
      !existsSync(join(root,'node_modules',name,'package.json'))).map(name=>'npm:' + name)
  } catch { return [] }
}
