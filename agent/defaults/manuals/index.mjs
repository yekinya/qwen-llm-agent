import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { webSurface, webGuides } from './web.mjs'
import { materialRequest, naturalScene, sceneGuides, textureGuide } from './nature.mjs'

// Keep the index in the bundle. Only read selected documents from the installed
// agent, never from a workspace path or a model-supplied file name.
const graphics=/\b3d\b|3d\s*(?:환경|조경|공간|씬|맵|풍경|그래픽|게임|장면|모델|렌더)|three[.\s-]*js|webgl|glsl/i
const site=/스타일\s*가이드|디자인\s*(?:시스템|토큰)|style\s*guide|design\s*(?:system|tokens?)|홈페이지|웹\s*(?:사이트|페이지|앱|디자인)|랜딩\s*페이지|대시보드|웹뷰|반응형|프론트엔드|website|home\s?page|landing\s?page|web\s*(?:page|design|app)|frontend|dashboard|index\.html/i
const setting=/풍경|장면|경관|조경|지형|동굴|온실|정원|숲|초원|\b(?:scene|landscape)\b/i
// Building a game in index.html is a game task. A page about a game stays a website.
const gameWord=/\b(?:game|gameplay)\b|게임|플랫포머|슈팅|퍼즐|아케이드/i
const gamePromo=/(?:게임|game)\s*(?:소개|홍보|공략|landing|website|홈페이지|웹사이트)/i
const gameBuild=text=>gameWord.test(text)&&!gamePromo.test(text)&&
  /(?:게임|\bgame\b).{0,40}(?:만들|제작|구현|개발|작성|\b(?:build|make|create|implement|write)\b)|(?:canvas|캔버스|아케이드|2d|2차원|픽셀).{0,40}(?:게임|\bgame\b)|\b(?:build|make|create|implement|write)\b.{0,40}\bgame\b/i.test(text)
export const flatGame=text=>gameWord.test(text)&&!graphics.test(text)
// One object, not a place: its own guide replaces the landscape guides.
export const objectAsset=text=>/\b3d\b|3차원|입체/i.test(text)&&!setting.test(text)&&!gameWord.test(text)&&
  /오브젝트|객체|모델|에셋|애셋|소품|캐릭터|메시|조형|\b(?:objects?|models?|assets?|props?|mesh(?:es)?|characters?)\b/i.test(text)
export const styleSystem=text=>/스타일\s*가이드|디자인\s*(?:시스템|토큰)|브랜드\s*가이드|\b(?:style\s*guide|design\s*(?:system|tokens?))\b/i.test(text)
const visualWork=/묘사|표현|구현|만들어|모델링|조명|질감|디테일|렌더|시각화|재질|개선|다듬|design|build|render|detail|realistic/i
export function visualKind(text) {
  // A printable chart or brochure does not require a live website check.
  if(/pdf|인쇄|브로슈어|카탈로그|통계\s*차트|통계\s*그래프/i.test(text)&&
    !site.test(text)&&!graphics.test(text)&&!/웹|브라우저|화면|\b(?:ui|html|css|web)\b/i.test(text))return
  if(webSurface(text))return 'website'
  if(gameBuild(text))return 'game'
  if(site.test(text) && (!graphics.test(text)||/소개|홍보|게임|game|히어로|배경|장식|배너/i.test(text)))return 'website'
  if(/2d|2차원|평면\s*일러스트|픽셀\s*아트/i.test(text)&&!graphics.test(text))return
  if (/\b(?:game|gameplay|3d[- ]?game)\b|게임|플레이어|레이싱|플랫포머/i.test(text) &&
      !/(?:게임|game)\s*(?:소개|홍보|공략|landing|website|홈페이지|웹사이트)/i.test(text))return 'game'
  if(naturalScene(text))return 'landscape'
  if(!graphics.test(text) && materialRequest(text))return
  if(/^landscape\b|^detail$|\b(?:3d|rendered) scene\b/i.test(text)||graphics.test(text)||
    (setting.test(text)&&visualWork.test(text))||/^(?:[\w-]+\s+){0,3}scene$/i.test(text.trim()))return 'landscape'
  if(site.test(text))return 'website'
}

// Select instructions from capabilities, never a project identifier or a prompt template.
const buildIntent=/빌드|컴파일|링크\s*오류|테스트|단위\s*검사|명령어?\s*(?:체계|선택)|\b(?:build|compile|makefile|cmake|pytest|ctest|tests?|testing|gradlew|mvnw|commands)\b|^make(?:\s+-|$)/i
const codeIntent=/구현|리팩[터토]링|디버깅|버그|코드\s*(?:수정|작성|검토|개선|리뷰|변경)|개발\s*(?:절차|명령|가이드)|(?:기능|모듈|스크립트|서버|서비스|라이브러리|함수|프로젝트|로직|도구|라우팅|라우터|엔드포인트|API|CLI|코드|앱|프로그램|데이터\s*처리|변환기|파이프라인|소스).{0,42}(?:추가|변경|개발|만들|작성|수정|고쳐|고치|개선|실행|검증|동작|오류|점검|실패)|\b(?:implement|refactor|debug|bugfix|development|programming)\b|\b(?:fix|add|update|modify|create|write|develop|verify|run)\b.{0,55}\b(?:api|cli|module|code|script|server|library|feature|function|service|endpoint|pipeline|app|bug|parser|package)\b/i
// Only derived labels enter the selector. Do not feed tool payloads, source or logs back as instructions.
export function manualSignal(name,input,ok){
  if(name==='Bash'){
    const command=String(input?.command??'').slice(0,500)
    if(/(?:^|&&\s*|\n)\s*(?:[\w./-]+\/)?(?:make|gmake|cmake|ctest|ninja|cc|gcc|c\+\+|g\+\+|clang\+\+|tsc|pytest|gradlew|mvnw|(?:npm|pnpm|bun|yarn|go|dotnet|cargo)\s+(?:run\s+)?(?:build|test|check)|python3?\s+-m\s+(?:pytest|unittest))(?=\s|$)/i.test(command))return 'build'
    return
  }
  if(!ok||!['Read','Edit','Write'].includes(name))return
  const file=String(input?.file_path??'').split('/').at(-1)??''
  if(/^(?:GNUmakefile|Makefile|CMakeLists\.txt|package\.json|pyproject\.toml|build\.gradle(?:\.kts)?|pom\.xml|go\.mod|Cargo\.toml|.+\.csproj)$/i.test(file))return 'build'
  if(/\.(?:glsl|vert|frag)$/i.test(file))return 'shader'
  if(/\.(?:[cm]?[jt]sx?|cpp|cc|c|h|hpp|py|rs|go|cs|java|kt|swift|rb|php|sh|sql|html?|css|vue|svelte)$/i.test(file))return 'code'
}
const topics = [
  ['calendar','일정 찾기·등록·초대 응답',/일정|캘린더|달력|약속|회의\s*(?:시간|일정|잡)|미팅|초대장|\b(?:calendar|caldav|ics)\b/i],
  ['contacts','연락처 찾기·추가·내보내기',/연락처|주소록|\b(?:contacts|carddav|vcard)\b/i],
  ['mail','메일 연결·확인·답장·스팸 정리',/메일|스팸|아웃룩|\b(?:gmail|imap|outlook|qwen mail)\b/i],
  ['desktop','데스크탑 조작·정보 수집·문서·알림',/데스크[탑톱]|(?:모니터|바탕\s*화면).{0,18}(?:캡[처쳐]|스크린샷|클릭|드래그|스크롤)|생활\s*정보|상품\s*비교|쇼핑|일정\s*알림|관심사|브라우저.{0,16}(?:열어|보여|출력)|(?:자료|통계|보고서).{0,20}(?:저장|출력|보여)|\bqwen life\b|(?:\bqwen |\/)desktop\b/i],
  ['privacy','개인정보 보호·웹 검색·계정 연동',/\b(?:privacy|scret|oauth|qwen secret|qwen browser (?:search|read|account))\b|\/life\s+connect|(?:계정|메일|서비스).{0,12}(?:연동|연결)|\[private:|개인정보|비밀번호|웹\s*검색|자동\s*로그인|기사\s*읽|브라우저.*로그인/i],
  ['skills','스킬 등록·검색·설치와 실행 확인',/스킬|\bskills?\b|SKILL\.md/i],
  ['development','개발 절차와 프로젝트별 명령 선택 · commands',codeIntent],
  ['quality','소프트웨어·화면 품질 검수 · website, game, landscape, detail',/품질\s*(?:검수|게이트)|^quality$/i],
  ['git', 'Git 저장소, 브랜치, 커밋, 병합, 동기화', /\b(?:git|github|gitlab|cherry-pick|rebase|checkout|commit|stash|pull request)\b|깃(?:허브|랩|[을의에으 ]|$)|브랜치|커밋|리베이스|머지\s*충돌|풀\s*리퀘스트/i],
  ['mcp', 'MCP 서버 연결과 실제 도구 호출', /\bmcp\b|mcp__|\.mcp\.json|model context protocol|엠씨피/i],
  ['llm', 'Codex, 외부 모델 인증과 위임', /\b(?:codex|chatgpt|gpt|claude code|gemini|ollama|llm|openai|anthropic|lm studio)\b|(?:subscribe|구독)\s*인증|코덱스|외부\s*모델|챗지피티/i],
  ['image', '이미지 생성, 원본과 파일 검증', /(?:이미지|사진|그림|일러스트|그려|png|image|draw|render|illustration).{0,40}(?:생성|만들|그려|저장|변환|편집|검증|generate|save|create)|(?:generate|draw|create|edit|render).{0,36}(?:image|illustration|png|picture)|그려\s*(?:줘|주세요)|image_?gen/i],
  ['node', 'Node.js 런타임, npm, pnpm, yarn, Bun', /\b(?:node(?:\.js)?|nodejs|npm|npx|pnpm|yarn|bun|nvm|vitest|package\.json|corepack)\b|노드(?:제이에스|js)|프론트엔드.{0,8}의존성/i],
  ['runtime', 'Python, JVM, Go, Rust, .NET, 모바일 환경', /\b(?:python\d*|pip\d*|venv|uv|pyenv|poetry|java|jdk|openjdk|javac|maven|gradle|kotlin|golang|rust|cargo|rustup|dotnet|nuget|flutter|android sdk|swift|xcode|sdkman)\d*\b|\.net\b|파이썬|자바(?!스크립트)|가상\s*환경|\bgo (?:mod|build|test|version|install|환경|설치)/i],
  ['containers', 'Docker, Compose, 컨테이너 환경', /\b(?:docker|dockerfile|podman|containerd|compose\.ya?ml)\b|도커|컨테이너/i],
  ['system', '잠자기, 전원, 서비스, 프로세스, 예약 실행', /잠자기|잠들|절전|전원\s*관리|화면\s*꺼|시스템\s*종료|깨어\s*있|서비스\s*(?:시작|중지|재시작|등록|상태)|프로세스|예약\s*실행|포트\s*(?:확인|점유)|\b(?:caffeinate|pmset|suspend|sleep|awake|systemctl|systemd|launchctl|launchd|crontab|reboot|shutdown)\b/i],
  ['packages', '운영체제 패키지와 설치 범위', /\b(?:homebrew|brew|apt(?:-get)?|dnf|yum|pacman|apk|zypper|snap|flatpak)\b|홈브루|시스템\s*패키지|패키지\s*매니저/i],
  ['environment', '환경 진단, 셸, 경로, 권한', /환경\s*(?:설정|구성|변수|확인|진단|세팅)|시스템\s*정보|운영체제|실행\s*경로|권한\s*(?:오류|확인)|\b(?:shell|bash|zsh|uname|environment|architecture|PATH|arm64|x86_64)\b|셸|쉘/i],
  ['diagnostics', '장애진단, 원인 해소와 재검증', /장애|정체|멈[춤췄]|복구|오류|에러|실패|안\s*돼|안\s*되|시간\s*초과|\b(?:diagnose|recover|failed|error|EPERM|EACCES|ENOENT|timeout|ENOTFOUND)\b/i],
]
const osTopics = new Set(['packages','system','environment'])
const names = { darwin:'macos', mac:'macos', macos:'macos', linux:'linux' }
const label = s => Object.hasOwn(names,s) ? names[s] : 'unknown'
const base = () => process.env.QWEN4_AGENT_DIR
  ? join(process.env.QWEN4_AGENT_DIR,'defaults','manuals')
  : dirname(fileURLToPath(import.meta.url))

export function platforms(text, host = process.platform) {
  const result = []
  if (/\b(?:mac|macos|os x|darwin|macbook|imac)\b|맥(?:북|os|미니|용|에서|에|과|의|은|이|을|으로|\s|$)/i.test(text)) result.push('macos')
  if (/\b(?:linux|ubuntu|debian|fedora|rhel|arch linux|centos|alpine|rocky linux)\b|리눅스|우분투|데비안|페도라/i.test(text)) result.push('linux')
  if (/\b(?:windows|win32|powershell)\b|윈도우?/i.test(text)) result.push('unknown')
  return result.length ? result : [label(host)]
}

// Visiting a site with the owner's account: an https address, or a named site, with something to do there.
export const siteVisit=input=>/qwen browser (?:login|sites)|https:\/\/[^\s/]+\.[a-z]{2,}[^\s]*[\s\S]{0,80}(?:로그인|접속|들어가|방문|열어|확인|가져|조회|다운로드|신청|예약|작성|올려|\b(?:log ?in|sign ?in|visit|open)\b)|(?:사이트|홈페이지|웹페이지|포털|쇼핑몰|메일|카페|블로그)[\s\S]{0,40}(?:로그인|접속해|들어가|방문)|(?:로그인|접속)\s*해\s*서[\s\S]{0,60}(?:사이트|홈페이지|https?:)|2차\s*인증|브라우징/i.test(input)
// The owner's own servers, repositories, shares, cloud account and devices.
// Only a named Google service: schedules, contacts and mail go to the local apps first.
export const googleWork=input=>/qwen google|구글|google|지메일|gmail|드라이브\s*(?:확인|연결|연동|접근|설치|목록|조회|읽|보여|찾)/i.test(input)
export const remoteAccess=input=>/qwen access|\b(?:ssh|sftp|scp|smb|ec2|aws|s3|pem|bluetooth)\b|[\w.-]+@[\w-]+(?:\.[\w-]+)+(?![\w.-]*@)|블루투스|(?:내|우리|회사|운영|개발|테스트|원격|리눅스|클라우드)\s*(?:서버|저장소|레포|리포|인스턴스|nas|나스)|(?:서버|인스턴스|저장소|레포|리포지토리|깃허브|github|gitlab|bitbucket|공유\s*폴더|nas|나스)[\s\S]{0,40}(?:접속|연결|로그인|올려|내려|배포|푸시|push|pull|fetch|clone|클론|받아|확인|상태|조회|마운트)|(?:접속|연결)\s*(?:이력|기록|목록)|git\s+(?:push|fetch|pull|clone)|(?:푸시|클론)\s*해/i.test(input)
export const userFlow=input=>/qwen browser flow|\be2e\b|end.to.end|사용자\s*흐름|시나리오\s*테스트|통합\s*테스트|(?:로그인|회원\s*가입|로그아웃|결제|폼|메뉴|버튼|클릭|입력).{0,24}(?:테스트|검증|검사|확인|동작)|(?:테스트|검증|검사).{0,24}(?:로그인|회원\s*가입|메뉴|클릭)|(?:클릭|로그인)\s*(?:해\s*보|하면서|하며)/i.test(input)
export function selectManuals(request, {host = process.platform, targets, failed = false, activity, view, ownerRequest} = {}) {
  const input = request.normalize('NFC')
  const selected = topics.filter(([id,,match]) => id === input.trim() || match.test(input)).map(([id]) => id)
  const visual=view || visualKind(input)
  const web=visual==='website' ? webGuides(input,ownerRequest) : undefined
  // A game with no 3D subject gets the 2D guide alone, not scene and rendering material.
  const flat=visual==='game' && flatGame(ownerRequest ? ownerRequest.normalize('NFC')+'\n'+input : input)
  const scene=!flat && (visual==='landscape'||visual==='game')
  const sceneInput=scene && ownerRequest ? ownerRequest.normalize('NFC')+'\n'+input : input
  const object=visual==='landscape' && objectAsset(sceneInput)
  const guides=scene && !object ? sceneGuides(sceneInput) : []
  const asset=!visual && materialRequest(input)
  if(asset)selected.unshift('image')
  const build=activity!=='review' && (activity==='build'||buildIntent.test(input)||input.trim()==='development')
  const development=build||!!activity||!!visual||selected.includes('development')
  if(development)selected.unshift('development','quality')
  if(selected.includes('skills') && !activity && !failed)selected.unshift('skills')
  const systems = targets ?? platforms(input,host)
  if (selected.includes('llm') && /연동|인증|호출|연결/i.test(input) && !selected.includes('environment') && /현재\s*환경|실행\s*환경|샌드박스/.test(input)) selected.push('environment')
  if (/설치|셋업|\b(?:install|setup)\b/i.test(input) &&
      (!selected.some(k=>['skills','node','packages','mcp','llm','runtime','containers'].includes(k)) ||
      /(?:node(?:\.js)?|nodejs|python\d*|파이썬|java|자바|jdk\d*|docker|도커|rust|git)(?:\s+[\d.v]+)?(?:을|를)?\s*설치|\binstall\s+(?:node|nodejs|python\d*|java|jdk\d*|docker|rust|git)\b/i.test(input))) selected.push('packages')
  if (!selected.length && (systems.length > 1 || systems[0] !== label(host) || /맥북|리눅스|\b(?:macos|linux)\b/i.test(input))) selected.push('environment')
  const diagnosis=failed||selected.includes('diagnostics')
  const ids = [...new Set(diagnosis ? ['diagnostics',...selected] : selected)]
  const files = []
  const physical=ids.includes('desktop') && /데스크[탑톱]|바탕\s*화면|모니터|(?:\bqwen |\/)desktop\b/i.test(input)
  if((!physical || /브라우저|헤드리스|웹\s*페이지|\b(?:browser|headless|playwright)\b/i.test(input)) &&
     /^(?:browser|브라우저)$|\b(?:headless|screenshot|qwen browser)\b|헤드리스|스샷|스크린샷|(?:브라우저|화면)\s*(?:검사|검증|테스트|캡처|촬영)|\bpdf\b.{0,12}(?:저장|출력|내보내|변환|만들|export|save)/i.test(input))
    files.push('quality/references/browser.md')
  // A flow across screens needs a live browser session, not single captures.
  if(userFlow(input))files.push('quality/references/browser-flow.md')
  if(siteVisit(input))files.push('quality/references/browser-site.md')
  if(remoteAccess(input))files.push('quality/references/access.md')
  if(ids.includes('calendar'))files.push('calendar/SKILL.md')
  if(ids.includes('contacts'))files.push('contacts/SKILL.md')
  if(ids.includes('mail'))files.push('mail/SKILL.md')
  if(/(?:디스크|저장\s*공간|캐시\s*(?:파일|정리)|(?:unity|유니티).{0,15}백업|qwen disk\b)/i.test(input))
    files.push('quality/references/workbench.md')
  if(googleWork(input))files.push('quality/references/google.md')
  for (const id of ids.slice(0,5)) {
    if(id==='mail'||id==='contacts'||id==='calendar')continue
    files.push(id+'/SKILL.md')
    if(id==='image' && asset)files.push(textureGuide)
    if(id==='diagnostics' && (!visual||build) && (selected.includes('diagnostics')||development))files.push('diagnostics/references/triage.md')
    if(id==='development' && build)files.push('development/references/commands.md')
    if(id==='quality' && !visual)files.push('quality/references/software.md')
    if(id==='quality' && visual) {
      files.push('quality/references/visual.md')
      files.push('quality/references/'+(flat?'game-flat':object?'object':visual)+'.md')
      if(visual==='website'&&styleSystem(ownerRequest ? ownerRequest.normalize('NFC')+'\n'+input : input))files.push('quality/references/web-system.md')
      if(web)files.push(...web.design)
      if(scene)files.push('quality/references/detail.md',...guides)
      if(!flat&&(visual!=='website'||/three[.\s-]*js|webgl|glsl|3d/i.test(input))) files.push('quality/references/rendering.md')
      if(scene && (!guides.length||/물결|수면|투명|반사|굴절|젖|유리|동굴|목재|판재|\b(?:water|wet|glass|wood|reflection|refraction)\b/i.test(sceneInput)))files.push('quality/references/surface.md')
    }
    if (osTopics.has(id)) {
      for (const os of systems) if (os === 'macos' || os === 'linux') files.push(id+'/references/'+os+'.md')
    }
    if (id === 'runtime') {
      const parts = [
        ['python',/python|\bpip|venv|\buv\b|pyenv|poetry|파이썬|가상\s*환경/i],
        ['java',/java|jdk|maven|gradle|kotlin|sdkman|자바/i],
        ['compiled',/golang|\bgo\b|rust|cargo|dotnet|\.net|nuget/i],
        ['mobile',/flutter|android|swift|xcode/i],
      ]
      for (const [name,pattern] of parts) if (pattern.test(input)) files.push('runtime/references/'+name+'.md')
    }
  }
  // A recovered visual task must retain its subject guide even after errors.
  if(diagnosis && visual && !build)files.push('diagnostics/references/triage.md')
  // Drop examples before displacing a build, recovery, runtime or OS procedure.
  if(web && !build && !diagnosis && activity!=='review')files.push(...web.examples)
  return {host:label(host), systems, files}
}

export function manualPreamble({host,systems}) {
  const remote = systems.length !== 1 || systems[0] !== host || host === 'unknown'
  return ['실행 환경 ' + host + '/' + process.arch + ' · 대상 ' + systems.join(', '),
    remote ? '대상이 현재 호스트와 다르거나 복수 또는 미지원이다. 대상별로 설명하고 로컬에서 대상 시스템 명령을 실행하지 않는다.' :
      '사용자가 요청한 동작만 수행한다. 예시 명령은 권한을 부여하지 않는다. 실제 실행 결과로 검증한다.']
}

export function readManuals(selection, read = file => readFileSync(join(base(),file),'utf8')) {
  const {files} = selection
  if (!files.length) return {text:'', loaded:[]}
  const parts = manualPreamble(selection)
  let left = 4100
  const loaded = []
  for (const file of files) {
    if (!/^[a-z-]+\/(?:SKILL|references\/[a-z-]+)\.md$/.test(file)) throw Error('invalid manual path')
    try {
      const body = read(file).replace(/^---\r?\n[\s\S]*?\n---\r?\n/,'').trim()
      if (body.length > left) continue // never truncate a procedure in the middle
      parts.push(body)
      loaded.push(file)
      left -= body.length
    } catch { parts.push('매뉴얼 로드 실패 · '+file+' · 실행 전 도움말 확인 필요') }
  }
  return {text:parts.join('\n\n'), loaded}
}

export function manualCommand(args) {
  const match = /^--os\s+(\S+)(?:\s+|$)/.exec(args.trim())
  if (args.trim().startsWith('--os') && (!match || label(match[1]) === 'unknown')) return '대상은 macos 또는 linux로 지정하세요.'
  const term = args.trim().slice(match?.[0].length || 0).trim()
  if (!term || term === '--help') return ['공통 매뉴얼 · qwen manual [--os macos|linux] 주제 또는 요청문',
    '대화창에서 /manual git 또는 /manual --os linux 잠자기 방지',
    '웹 디자인 · website, b2b, b2c, b2c editorial|store|story|poster|playful|immersive',
    '자연 환경 · vegetation, terrain, contact, textures',
    '브라우저 촬영 · browser',
    ...topics.map(([key,title])=>key+' · '+title)].join('\n')
  const query=/^(?:cave|동굴)$/i.test(term)?'detail':
    /^(?:vegetation|terrain|contact)$/i.test(term)?'landscape '+term:
    /^textures$/i.test(term)?'texture image':term
  const selection = selectManuals(query,{targets: match ? [label(match[1])] : undefined})
  const {text,loaded}=readManuals(selection)
  return text ? ['선택 문서 · '+loaded.join(', '),text].join('\n') : '일치하는 매뉴얼이 없습니다. /manual 에서 목록을 확인하세요.'
}
