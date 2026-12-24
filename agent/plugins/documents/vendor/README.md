# 내재화한 외부 소스

## vendor/ieumoffice

| 항목 | 값 |
|---|---|
| 원본 | https://github.com/pblsketch/ieumoffice (GenOffice 기반 이음오피스) |
| 고정 커밋 | `2b4a2cfa9f75928261d012e9cb4265028d6f8355` |
| 라이선스 | Apache-2.0 (`ieumoffice/LICENSE`, 고지 `ieumoffice/NOTICE`). `ieumoffice/vendor/rhwp-core`는 MIT (rhwp, `vendor/rhwp-core/LICENSE`) |
| 범위 | `engine/entry.ts`가 가져오는 모듈의 소스 1,293개와 편집기 빌드에 필요한 파일. 목록과 sha256은 `ieumoffice/manifest.json` |

### 무엇을 쓰는가
- 문서 엔진: HWP·HWPX 편집 세션, Word(DOCX·ODT·DOC)·PowerPoint(PPTX·PPT) 연산, PDF 읽기, Markdown 변환 (`packages/cli/src/formats/*`).
- AI 게이트: `packages/agent-core`(AgentLoop, composeSkills)와 앱의 AI 기술(`apps/hwp/src/renderer/ai/hwp-skill.ts`, `apps/docs/...`).
- 한글 편집기: rhwp-studio v0.9.1에 이음오피스 패치·플러그인(`apps/hwp/scripts`, `apps/hwp/studio-plugin`)을 적용해 빌드.

### 쓰지 않는 것
클라우드 검색·이미지 생성, 구독 로그인, 스킬 설치, CLI 감사 로그(`~/.ieumoffice`), 데스크톱 앱 셸. 이 플러그인은 이음오피스 CLI나 앱을 설치하거나 실행하지 않는다. 엔진이 읽는 사용자 데이터 폴더는 `GENOFFICE_USER_DATA`로 플러그인의 `.local/ieum-data`를 가리킨다.

### 수정 원칙
- 이 폴더의 파일은 원본 그대로 둔다. 바꿔야 하면 `gate/`나 `engine/`의 우리 코드에서 감싸거나, 원본 저장소에 맞춘 패치로 다시 내재화한다. `node scripts/build.mjs`는 manifest와 다른 파일을 빌드 전에 알린다.
- 바이너리(wasm)는 저장하지 않는다. 빌드할 때 고정 커밋에서 받아 manifest의 sha256으로 검증한다.

### 다시 내재화하기 (관리자)
1. `scripts/vendor.mjs`의 `PIN.commit`을 바꾼다.
2. `node scripts/vendor.mjs --fetch` (전체 저장소를 `.local/ieum-cli`에 받고 의존성을 설치한 뒤, 엔트리가 실제로 쓰는 소스만 복사).
3. manifest의 `npm` 버전을 `package.json`에 맞추고 `npm install --ignore-scripts`.
4. `node scripts/build.mjs`, `npm test`.

사용자 설치는 `qwen doc setup` 하나로 끝난다(`npm ci` 후 `scripts/build.mjs`).

### 보안 패치로 올린 버전
manifest의 잠금 버전보다 올려 쓰는 패키지(2026-12-18 `npm audit` 기준):

| 패키지 | 이음오피스 잠금 | 사용 | 이유 |
|---|---|---|---|
| fast-xml-parser | 5.10.1 | 5.12.1 | PPTX 파싱(사용자 파일 경로) 취약점 |
| undici | 6.29.0 | 6.29.2 | 엔진 DOM·fetch 경로 취약점 |
| vite | 7.3.7 | 7.3.8 | 편집기 빌드 도구(개발 서버는 쓰지 않음) |

`pptxgenjs`(image-size 경유 경고 2건)는 테스트 견본 생성용 개발 의존성이며 실행 경로에 없다.
