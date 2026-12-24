# 오피스 편집기 통합 설계 (Word·PowerPoint·한글 공통)

작성: 요구사항 분석·설계(Claude) · 구현·테스트: Codex(외주) · 검수: Claude

## 1. 문제 (2026-12-19 사용자 보고)

1. Word·PowerPoint 창은 보기 화면(쪽 그림)과 편집 화면(우리가 만든 문단 블록 편집기)이 서로 다른 렌더러다. [편집]을 누르면 모양이 깨진 다른 화면이 된다.
2. 이음오피스 앱은 Word(`apps/docs`, Tiptap + docx-engine, Word식 리본)와 슬라이드(`apps/slides`) 편집기를 잘 구현했다. 우리는 그 중 한글(rhwp-studio)만 가져왔다.
3. 보기와 편집은 같은 렌더러를 써야 한다.
4. AI가 화면을 모른다. 지금 보는 쪽, 그 쪽의 모든 요소, 스크린샷, 쓸 수 있는 기능 목록이 프롬프트에 없다. "맨 아래로", "맨 위로" 같은 보기 조작이 없다. 고친 글이 주변의 같은 역할 요소(글꼴·크기)와 어긋난다.

## 2. 결론

이음오피스의 실제 편집기 화면(렌더러)을 그대로 우리 창에 넣는다. 보기·편집은 같은 화면이고 읽기 전용 여부만 다르다.
이음오피스는 Electron 앱이므로 **Electron 흉내 층**을 하나 만들어 모든 이음오피스 편집기에 공통으로 쓴다.

```
우리 창 (Playwright 브라우저, https://office.local/)
 ├─ 바깥 페이지(우리): 머리줄[보기|편집|집중 편집] [기록] [PDF] [저장] [AI] + AI 게이트 패널(공통) + 버전 기록
 └─ iframe: 이음오피스 편집기 렌더러 (docs | slides)  ← vite로 브라우저용 빌드
      ├─ 그들의 preload(index.ts)를 브라우저용으로 번들 ─ 'electron' → shim/renderer (ipcRenderer, contextBridge)
      │      ipcRenderer.invoke(ch,…) ──binding: qwenIpc──▶ Node
      └─ 우리 어댑터(qwen-adapter): window.qwenAgent (AI 도구·문서 상태·보기 조작)

Node (창 호스트)
 ├─ shim/main: 가짜 ipcMain·BrowserWindow·app·dialog… ('electron' 별칭)
 ├─ docs: 우리가 구현한 docs:* 채널 몇 개 (열기·저장·글꼴 등), 나머지는 기본 응답
 ├─ slides: 그들의 slides-main.ts를 esbuild로 묶어 registerSlidesIpc() 그대로 실행 (덱 세션이 main에 있음)
 └─ 저장 → versions.saveVersion (문서 폴더의 원본·vN·md·개인 기록)
```

### 실측 근거 (스파이크)
- `apps/docs`는 `vite build --config vite.renderer.config.ts`로 4초에 빌드된다(7.2 MB). `window.desktop` 최소 흉내만으로 18쪽 실제 docx가 이음오피스 앱과 같은 모양·같은 리본으로 열렸다(`getAiSettings`가 null이면 죽음, `genoffice-app://ui-fonts/` 글꼴 경로만 실패).
- `apps/slides`는 덱 모델이 main 프로세스에 있다(`registerSlidesIpc`, 채널 약 160개, `slides-main.ts` 6,034줄). electron에서 쓰는 것은 ipcMain·app·webContents·shell·nativeImage·BrowserWindow·screen·net·dialog·clipboard뿐이다.
- 고정 커밋 `2b4a2cf…` 전체 저장소와 의존성이 `.local/ieum-cli`에 있다(`scripts/vendor.mjs --fetch`).

## 3. 원칙
- 이음오피스 소스(`.local/ieum-cli`, `vendor/ieumoffice`)는 고치지 않는다. 별칭(alias), 빌드 플러그인, 흉내 모듈, 어댑터로 감싼다.
- 외부 네트워크 금지: 창의 모든 요청은 `https://office.local/`만. 구독·클라우드·웹 검색·드라이브·업데이트 채널은 흉내에서 거절(null 또는 명시적 오류).
- 이음오피스 자체 AI 패널은 끈다(`aiOfficeEditorChoice`의 AI 꺼짐). AI는 바깥의 공통 게이트 하나만 쓴다(한글과 같음).
- 사용자 홈에 쓰지 않는다. `app.getPath('userData')` 등은 `.local/ieum-data`.
- 파일 저장은 언제나 `versions.saveVersion`을 거친다(원본 보존, vN, md, 개인 기록).

## 4. 구성 요소와 작업 단위 (Codex 위임)

| 번호 | 산출물 | 내용 | 완료 조건 |
|---|---|---|---|
| W1 | `scripts/build-office.mjs`, `office/vite.config.mjs`, `office/entry/*` | `.local/ieum-cli`의 docs·slides 렌더러를 브라우저용으로 `.local/office/{docs,slides}`에 빌드. 'electron' 별칭, 그들의 preload를 같은 번들에 포함, `genoffice-app://` 자원 경로를 `/office-assets/…`로 바꿈, 우리 어댑터 엔트리 포함. 고정 커밋 확인 | 두 빌드가 성공하고 `build.json`(커밋, 시각) 기록 |
| W2 | `office/shim/renderer.js`, `office/shim/main.mjs`, `office/ipc-host.mjs` | Electron 흉내. 렌더러: `ipcRenderer.invoke/send/on/once/removeListener`, `contextBridge.exposeInMainWorld`, `webUtils.getPathForFile`. 바이너리(ArrayBuffer·Uint8Array)는 직렬화 규약으로 왕복. Node: `ipcMain.handle/on/removeHandler`, `BrowserWindow`(창 1개=페이지 1개, `webContents.send` → 렌더러 이벤트), `app`, `dialog`(취소), `shell`·`net`(거절), `nativeTheme`, `clipboard`, `nativeImage`, `screen`. 등록 안 된 채널은 기본 응답과 한 번의 경고 기록 | 단위 테스트: invoke 왕복(바이트 포함), main→렌더러 이벤트, 미등록 채널 |
| W3 | `office/docs-host.mjs` | Word 채널 구현: `app:get-language`(ko)·`app:get-theme`, `docs:consume-pending-open`(현재 파일), `docs:save`(→ saveVersion), AI 설정 기본값, 최근 파일 빈 목록, 글꼴 정보 등. ODT는 같은 흐름 | 실제 docx가 열리고 저장 시 문서 폴더에 vN |
| W4 | `office/slides-host.mjs` | 그들의 `slides-main.ts`를 esbuild로 묶고('electron' → shim/main) `registerSlidesIpc()` 실행. `slides:consume-pending-open`이 현재 pptx를 돌려주게 연결(그들의 pending 큐 API 사용), 저장은 saveVersion | pptx가 열리고 글 고치기·저장 왕복 |
| W5 | `src/office-window.mjs`, `web/office/*` | 바깥 창: 한글 창(`src/hangul-window.mjs`, `web/hwp/*`)과 같은 머리줄·모드·게이트·버전 기록·PDF. 보기 모드 = 그들 리본 숨김 + 본문 입력 차단(한글 셸과 같은 방식), 편집 = 그들의 리본 그대로. `src/window.mjs`의 `show()`가 docx·odt·doc(변환 후)·pptx·ppt를 이 창으로 보냄 | e2e: 보기에서 입력 안 됨, 편집에서 입력·저장 → vN, 렌더 모양이 두 모드에서 같음(스크린샷 비교) |
| W6 | `office/entry/qwen-adapter.ts` + `gate/formats/live.mjs` | 페이지 안 `window.qwenAgent`: `tools()`(그들의 `createDocsSkill`/`createSlidesSkill` 도구 정의), `execute(call)`, `systemPrompt()`, `state()`(아래 7), `view(op)`(아래 8). Node 쪽 `liveSkill(page)`가 이것을 게이트의 skill로 감쌈 | 게이트로 "제목을 바꿔줘"가 화면에 바로 반영, 되돌리기 가능 |
| W7 | AI 문맥 (모든 형식, 한글 포함) | 요청마다 프롬프트에 붙임: 현재 쪽 번호/전체 쪽, 그 쪽의 요소 목록(종류·글·글꼴·크기·굵기·정렬·위치), 선택 영역, 보이는 화면 스크린샷 1장(이미지), 쓸 수 있는 도구 이름 목록 | 게이트 요청 기록에 위 항목이 있음 (단위 테스트) |
| W8 | 보기 조작 도구 (공통) | `view_scroll{to: top|bottom|page|next|prev, page?}`, `view_find{text}`(찾아 화면에 보이기·선택), `view_zoom{percent|fit}`, `view_select{target}`. 한글은 studio automation, docs는 에디터 스크롤 컨테이너, slides는 슬라이드 선택 | "맨 아래로 스크롤해줘"가 실제로 스크롤 |
| W9 | 비슷한 요소 따라 쓰기 | 글을 새로 넣거나 바꿀 때, 같은 역할 요소(같은 표 열의 칸, 같은 수준의 목록·제목, 이웃 문단)의 글자 모양을 따른다. 한글: 새 문단·칸 채우기 후 이웃의 글자 모양(charShape) 복사. docs: 그들의 `inherit-formatting.ts` 사용. 도구 결과에 적용한 모양을 적음 | 단위 테스트: 표 칸 채우기 결과의 글꼴·크기가 같은 열 다른 칸과 같음 |
| W10 | 테스트 | 각 단위의 node:test + Playwright e2e. 합성 문서로만(실제 사용자 문서 금지) | `npm test` 통과 |

순서: W1·W2 → W3 → W5(docs) → W6·W7·W8 → W4 → W5(slides) → W9 → W10 정리.

## 5. 인터페이스 (고정)

### 5.1 렌더러 ↔ Node IPC
- 페이지 → Node: `await window.qwenIpc({kind:'invoke'|'send', channel, args})` (Playwright `exposeBinding`). 결과 `{value}` 또는 `{error}`.
- Node → 페이지: `page.evaluate(([channel,args])=>window.__qwenIpcEmit(channel,args), …)`.
- 값 직렬화: `encode(value)`는 ArrayBuffer/TypedArray를 `{__qwenBytes:'<base64>', type:'ArrayBuffer'|'Uint8Array'|…}`로, `decode`는 반대로. 깊은 구조 재귀. 양쪽이 같은 모듈(`office/shim/codec.js`)을 씀.
- 이벤트 객체: 렌더러 리스너는 `(event, ...args)`를 받는다. `event = {sender:null}`.
- Node 핸들러는 `(event, ...args)`를 받는다. `event = {sender: webContents}` (webContents.id는 창마다 고유 정수).

### 5.2 `window.qwenAgent` (페이지 안, 형식 공통)
```ts
interface QwenAgent {
  kind: 'docs' | 'slides' | 'hwp'
  systemPrompt(): string                       // 그들 skill의 지시문(우리 규칙은 Node에서 덧붙임)
  tools(): {name, description, inputSchema}[]  // 그들 skill 도구 + view_* 도구
  execute(call: {id, name, input}): Promise<{output: string, isError?: boolean, mutated?: boolean, summary?: string}>
  state(): Promise<{page: number, pages: number, selection: string|null,
                    elements: {id, kind, text, font?, size?, bold?, align?, box?: {x,y,w,h}}[]}>
  setReadOnly(on: boolean): void
  bytes(): Promise<Uint8Array>                 // 지금 화면의 문서를 파일로
}
```
한글은 기존 `window.hwpInvoke`·studio automation 위에 같은 모양을 만든다(`web/hwp/shell`).

### 5.3 게이트 쪽
- `gate/formats/live.mjs`: `liveSkill({page, frame})` → 문서 세션 기술 (`tools`, `executeTool`, `systemPrompt`, `prepareToolInput`).
- D2에서는 `document_session_open`에 현재 문서 상태를, `document_session_view`에 화면 이미지를 넣는다.

## 6. 비기능
- 첫 화면 3초 이내(18쪽 docx 기준 스파이크 약 1.5초), 외부 요청 0건, 페이지 오류 0건.
- 빌드 산출물은 `.local/office`(git 제외). `qwen doc setup`이 W1을 실행.
- 라이선스: 이음오피스 Apache-2.0 고지 유지(`.local/office/*/NOTICE`).
