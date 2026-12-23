// Pivotal decisions. One choice per kind of work changes the whole deliverable
// and cannot be recovered from the request: the toolchain and output format.
// The harness asks it once before any model call. A request, an existing
// project or a remembered answer that already settles it suppresses the question.
import { accessSync, constants, existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { visualKind } from './index.mjs'

const make = /만들|제작|생성|구현|개발|작성|그려|디자인해|모델링|뽑아|\b(?:build|make|create|generate|implement|design|model)\b/i
// A question about how to do something is answered, not built.
const inquiry = /[?？]\s*$|어떻게|방법(?:을|이|은)?\s*(?:알려|설명)|추천해|뭐가\s*좋|차이(?:가|를|점)|\b(?:how (?:do|to|can)|which is better|what is)\b/i

const frames = [
  { id: 'asset3d', header: '제작 도구',
    question: '어떤 제작 도구와 산출 형식으로 만들까요?',
    match: text => /\b3d\b|3차원|입체/i.test(text) &&
      /오브젝트|객체|모델|에셋|애셋|소품|캐릭터|메시|조형|\b(?:objects?|models?|assets?|props?|mesh(?:es)?|characters?)\b/i.test(text),
    decided: /blender|블렌더|three[.\s-]*js|쓰리\s*js|webgl|babylon|godot|고도\s*엔진|unity|유니티|unreal|언리얼|tripo|meshy|higgsfield|힉스필드|openscad|\b(?:glb|gltf|fbx|usdz?|stl|obj)\b|\.blend\b/i,
    options: [
      { key: 'blender', needs: 'blender', label: 'Blender 스크립트 → GLB', description: 'Blender Python으로 모델링·재질·렌더까지 하고, 어느 엔진에서나 여는 GLB로 내보냅니다.' },
      { key: 'three', label: 'Three.js 코드 생성 (웹)', description: '브라우저에서 바로 돌려 보는 코드 기반 메시와 재질입니다. 뷰어 페이지를 함께 만듭니다.' },
      { key: 'godot', needs: 'godot', label: 'Godot 4 씬', description: 'Godot 프로젝트에서 바로 쓰는 .tscn 씬과 리소스로 만듭니다.' },
      { key: 'fbx', needs: 'blender', label: 'Unity·Unreal용 FBX', description: 'Blender에서 만들어 FBX로 내보내고 엔진 임포트 설정을 함께 적습니다.' },
    ],
    prefer: (_, has) => has('blender') ? 'blender' : 'three' },
  { id: 'game', header: '게임 런타임',
    question: '어떤 런타임으로 게임을 만들까요?',
    match: text => visualKind(text) === 'game',
    decided: /canvas|캔버스|html5?|index\.html|\.[jt]s\b|자바스크립트|javascript|typescript|라이브러리\s*없이|바닐라|vanilla|three[.\s-]*js|webgl|babylon|phaser|페이저|pixi|godot|고도\s*엔진|unity|유니티|unreal|언리얼|pygame|파이게임|love2d|bevy|raylib|sdl|c\+\+|\b(?:python|rust|lua|swift|kotlin)\b|파이썬/i,
    options: [
      { key: 'canvas', label: 'HTML5 Canvas 2D', description: '외부 라이브러리 없이 index.html과 스크립트만으로 브라우저에서 바로 실행됩니다.' },
      { key: 'three', label: 'Three.js (3D 웹)', description: '브라우저에서 도는 3D 게임입니다. 조명·재질·카메라를 Three.js로 구성합니다.' },
      { key: 'phaser', label: 'Phaser 3 (2D 웹)', description: '씬·물리·입력을 갖춘 2D 프레임워크입니다. npm 패키지 설치가 필요합니다.' },
      { key: 'godot', needs: 'godot', label: 'Godot 4', description: '데스크톱·모바일로 내보낼 수 있는 엔진 프로젝트로 만듭니다.' },
    ],
    prefer: text => /\b3d\b|3차원|입체/i.test(text) ? 'three' : 'canvas' },
  { id: 'styleguide', header: '가이드 형식',
    question: '스타일 가이드를 어떤 형식으로 만들까요?',
    match: text => /스타일\s*가이드|디자인\s*(?:시스템|토큰|가이드)|브랜드\s*가이드|\b(?:style\s*guide|design\s*(?:system|tokens?)|brand\s*guidelines?)\b/i.test(text),
    decided: /html|css|scss|figma|피그마|json|markdown|마크다운|\.md\b|pdf|storybook|스토리북|tailwind|테일윈드|notion|노션|react|리액트/i,
    options: [
      { key: 'html', label: 'HTML 견본 페이지 + CSS 토큰', description: '색·활자·간격·컴포넌트 견본을 실제로 렌더링한 페이지와 CSS 변수 파일입니다.' },
      { key: 'tokens', label: '디자인 토큰 JSON + 문서', description: 'W3C 토큰 형식 JSON과 Markdown 문서입니다. Figma와 코드 양쪽으로 가져가기 좋습니다.' },
      { key: 'tailwind', label: 'Tailwind 테마 + 견본 페이지', description: 'Tailwind 설정에 토큰을 넣고 견본 페이지로 확인합니다. npm 패키지 설치가 필요합니다.' },
    ],
    prefer: () => 'html' },
  { id: 'web', header: '웹 스택',
    question: '어떤 스택으로 만들까요?',
    match: text => visualKind(text) === 'website',
    decided: /html|css|정적|static|바닐라|vanilla|라이브러리\s*없이|react|리액트|vite|next|vue|nuxt|svelte|astro|angular|tailwind|테일윈드|wordpress|워드프레스|php|django|flask|fastapi|rails|spring|스프링|jsp|\.[jt]sx?\b/i,
    options: [
      { key: 'static', label: 'HTML·CSS·JS 정적 페이지', description: '빌드 도구 없이 파일을 열면 바로 동작합니다. 랜딩·소개 페이지에 맞습니다.' },
      { key: 'react', label: 'React + Vite', description: '컴포넌트와 상태가 많은 화면에 맞습니다. npm 패키지 설치가 필요합니다.' },
      { key: 'next', label: 'Next.js', description: '여러 페이지, 서버 렌더링과 API 경로가 필요할 때 씁니다. npm 패키지 설치가 필요합니다.' },
    ],
    prefer: text => /대시보드|관리자|어드민|로그인|웹\s*앱|\b(?:dashboard|admin|web\s*app|spa)\b/i.test(text) ? 'react' : 'static' },
]

const apps = { blender: '/Applications/Blender.app', godot: '/Applications/Godot.app' }
function installed(name) {
  if (apps[name] && existsSync(apps[name])) return true
  for (const dir of (process.env.PATH || '').split(':')) {
    if (!dir) continue
    try { accessSync(join(dir, name), constants.X_OK); return true } catch {}
  }
  return false
}

// What the project already is settles the choice without a question.
export function projectStack(root) {
  if (!root) return {}
  const found = {}
  try {
    const names = readdirSync(root)
    if (names.includes('project.godot')) found.godot = 'Godot 프로젝트'
    if (names.some(name => name.endsWith('.uproject'))) found.unreal = 'Unreal 프로젝트'
    if (names.includes('ProjectSettings') && names.includes('Assets')) found.unity = 'Unity 프로젝트'
    if (names.some(name => name.endsWith('.blend'))) found.blender = 'Blender 파일'
    if (names.includes('index.html') && !names.includes('package.json')) found.static = '정적 HTML·CSS·JS'
    if (names.includes('package.json')) {
      const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
      const deps = { ...manifest.dependencies, ...manifest.devDependencies }
      for (const [name, label] of [['three', 'Three.js'], ['phaser', 'Phaser'], ['next', 'Next.js'], ['react', 'React'],
        ['vue', 'Vue'], ['svelte', 'Svelte'], ['astro', 'Astro'], ['tailwindcss', 'Tailwind']])
        if (deps[name]) found[name] = label
    }
  } catch {}
  return found
}
const relevant = {
  asset3d: ['godot', 'unreal', 'unity', 'blender', 'three'],
  game: ['godot', 'unreal', 'unity', 'phaser', 'three'],
  styleguide: ['tailwindcss'],
  web: ['next', 'react', 'vue', 'svelte', 'astro', 'static'],
}

export function pivotalDecision(request, { root, has = installed, preferences = {} } = {}) {
  const text = String(request ?? '').normalize('NFC')
  // A pasted specification already carries its own decisions.
  // "제작중인 서비스", "내가 만든 앱" describe something that exists. Only a verb that asks for work counts.
  const asked = text.replace(/(?:제작|개발|구현|작성)\s*(?:중|하고\s*있|하던|한|했던|된)|만들(?:고\s*있|던|었던)|만든|만드는\s*중/g, ' ')
  if (!make.test(asked) || inquiry.test(text) || text.length > 1200) return
  const frame = frames.find(f => f.match(text))
  if (!frame || frame.decided.test(text)) return
  const stack = projectStack(root)
  const existing = relevant[frame.id].find(key => stack[key])
  if (existing) return { id: frame.id, header: frame.header, answer: stack[existing] + ' (기존 프로젝트)', source: '프로젝트' }
  const remembered = preferences[frame.id]
  if (typeof remembered === 'string' && remembered.trim())
    return { id: frame.id, header: frame.header, answer: remembered.trim().slice(0, 120), source: '이전 선택' }
  const first = frame.prefer(text, has)
  const options = [...frame.options].sort((a, b) => (b.key === first) - (a.key === first)).map(option => {
    const missing = option.needs && !has(option.needs)
    return { label: option.label + (option.key === first ? ' (권장)' : ''),
      description: option.description + (missing ? ' 이 컴퓨터에 ' + option.needs + '가 없어 먼저 설치해야 합니다.' : '') }
  })
  return { id: frame.id, header: frame.header,
    question: { question: frame.question, header: frame.header, multiSelect: false, options } }
}
