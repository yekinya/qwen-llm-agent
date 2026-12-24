# D2 문서 세션 검수 기록

## 실행 결과

| 경로 | 명령 | 전체 | 통과 | 실패 | 건너뜀 |
|---|---|---:|---:|---:|---:|
| agent | `node --test tests/hub/hub*.test.mjs` | 64 | 61 | 0 | 3 |
| plugins/documents | `npm test` | 132 | 94 | 36 | 2 |
| plugins/documents | `node --test --test-concurrency=1 test/gate.test.mjs test/panel.test.mjs test/spoke.test.mjs test/versions.test.mjs` | 34 | 34 | 0 | 0 |
| openclaude | `../bin/bun test src/services/api/openaiShim.test.ts -t 'local Qwen receives'` | 1 | 1 | 0 | 0 |

문서 부분 검사는 전체 검사에 포함된다. OpenClaude는 이미지 전달 검사만 선택했고 나머지 3개는 필터에서 제외했다. 가짜 qwen 실행 파일로 변경 피드부터 MCP 도구 7개와 응답 수신까지 메모리 통합 검사를 통과했다. 실제 소켓은 이 환경에서 바인드할 수 없었다. 소켓 테스트 재실행 승인 요청은 `approval request failed`로 거절됐다.

## 바꾼 파일

경로는 agent 기준이다. 중괄호 안은 같은 폴더와 확장자를 공유하는 파일들이다.

- 허브에서 `hub/{assistant,hook,hub,ipc,proxy,pseudonym,spoke,view}.mjs`, `hub/jobs/assistant.json`, `tests/hub/hub-document-session.test.mjs`를 변경하거나 추가했다.
- 아래는 모두 `plugins/documents/` 아래에 있다.

| 작업 | 파일 |
|---|---|
| 바퀴살과 창 통신 | `mcp/{engine,files,panel,server,session,sessions}.mjs` |
| 형식 기술과 엔진 | `engine/entry.ts`, `gate/{common-skill,gate,headless}.mjs`, `gate/formats/{live,ops,view-docs,view-hwp}.mjs`, 삭제한 `gate/transport.mjs` |
| 진입점과 저장 | `src/{assistant,cli,create,hangul-window,library,office-window,session,versions,window}.mjs` |
| 화면 | `web/{app,gate-panel,hwp/app}.js` |
| 검증 | `test/panel-fixture.mjs`, `test/{editing,gate,hangul-window,integration,office-host,office-slides,office-window,office-window-slides,panel,spoke,versions,window}.test.mjs` |
| 설명과 검수 | `README.md`, `skills/documents/SKILL.md`, `wiki/process/문서 작성 절차.md`, `design/{d1-spoke,office-editors,d2-checks}.md`, `design/d2-docs.patch` |

아키텍처 원문은 허용된 쓰기 경로 밖에 있다. 프로젝트 루트에서 `git apply --check agent/plugins/documents/design/d2-docs.patch`로 적용 가능성을 확인했다. 감사 2번의 해결 표시, 구현 위치, 승인 등급과 패널 동작을 담았다. 다른 감사 항목은 이번 검수 범위에 포함하지 않았다.

## DOCX 엔진 세션 예시

등록된 문서 ID와 반환된 UUID는 각각 D와 S로 줄였다. 결과는 필요한 필드만 표시했다. 허브 프록시에서 호출할 때는 도구에 `mcp__plugin_hub_spokes__documents__`를 붙인다.

| 도구 | 입력 | 결과 |
|---|---|---|
| `document_session_open` | `{"id":"D","mode":"edit"}` | `{"session_id":"S","revision":0,"kind":"word"}`와 guide, 도구 목록 |
| `document_session_tools` | `{"session_id":"S","name":"findReplace"}` | `method=apply`, `approval=session`, 입력 스키마 |
| `document_session_read` | `{"session_id":"S","name":"read_document","input":{}}` | 본문에 ‘초안’이 있는지 확인 |
| `document_session_apply` | `{"session_id":"S","revision":0,"name":"findReplace","input":{"find":"초안","replace":"최종안"}}` | `{"mutated":true,"revision":1}` |
| `document_session_read` | `{"session_id":"S","name":"read_document","input":{}}` | 본문에 ‘최종안’이 있는지 확인 |
| `document_session_save` | `{"session_id":"S","revision":1}` | `{"revision":2,"version":1,"name":"운영 v1.docx"}` |
| `document_session_close` | `{"session_id":"S"}` | `{"closed":true}` |

창에서는 `open`에 현재 문서 ID만 보내고 실제 연결 정보는 허브에서 붙인다. `has_view`가 참이면 `document_session_view({"session_id":"S"})`로 화면을 확인한다. 한글·Word·슬라이드에서는 편집기 캡처가 첫 이미지이고 이후 이미지가 오너가 표시한 영역이다. 화면 응답은 MCP `content`에 텍스트와 이미지 블록을 넣는다. OpenClaude의 [MCP 결과 처리](../../../openclaude/src/services/mcp/client.ts#L2503)가 이미지를 읽도록 이 응답에서 우선순위가 높은 `structuredContent`를 생략했다. [OpenAI 호환 변환](../../../openclaude/src/services/api/openaiShim.ts#L166)은 도구 메시지 다음에 이미지가 있는 사용자 메시지를 붙인다.

## 실제 환경에서 확인할 항목

- 패널에서 한글 표의 빈칸을 채우고 Word 문단과 슬라이드 제목을 각각 바꾼다. 화면에 바로 반영되는지와 저장 직후 버전 파일, 원본 바이트, 문서 ID로 다시 연 결과를 확인한다.
- 표시한 영역을 질문하고 쪽 이동과 확대 후에 화면을 다시 읽게 한다. 질문만 모드, 중지, 집중 편집의 반영 버튼과 되돌리기도 확인한다.
- 완료 목록의 초록 취소선, 실패 사유의 빨간 표시, 기본으로 접힌 과정과 진행 문구를 확인한다.
- 터미널에서 허브가 실행 중일 때 ai와 new의 응답, 새 파일, 중지 동작을 확인한다.

## 환경별 미검증 테스트 이름

소켓 항목은 테스트 실행기가 건너뛰었다. Chromium 실행 실패와 미리보기 누락, 로컬 서버의 listen EPERM은 전체 실행에서 실패로 집계했다. 한글 미리보기는 [그림 생성기](../formats/hangul-preview.mjs)가 브라우저를 실행할 수 없을 때 문구만 반환하여 그림 검사가 실패했다.

### Unix 소켓 바인드 제한 3개

- Unix 소켓 · 문서 패널 → 변경 피드 → 가짜 qwen의 MCP 편집·화면 검증 → assistant_reply
- recall documents와 동기 회상 훅이 허브 소켓의 documents_list를 호출한다
- 실제 소켓 0600, MCP 도구·승인 주석·가림, 창 호출과 CLI 출력 최소화

### Chromium 실행 실패 33개

- 연속 보기 · 스크롤, 쪽 바로가기, 여러 쪽의 직접 수정 유지
- PDF 빈칸 · 질문 모드, 연월과 이름, 제안 위치, 적용 및 원본 유지
- Word · 본문 표에서 직사각형 병합 후 텍스트와 형태 확인
- PDF 제안을 직접 편집으로 인계하고 취소해도 원본 보존
- hwp · 보기는 읽기 전용, 편집에서 입력·저장, 저장마다 새 버전, 밖에서 바뀐 최신본도 보관
- hwpx · 보기는 읽기 전용, 편집에서 입력·저장, 저장마다 새 버전, 밖에서 바뀐 최신본도 보관
- 표 · 입력 탭의 표 칸 고르기로 표를 넣으면 표 상황 탭이 나온다
- AI · 할 일 목록(완료/실패)만 보이고 고친 내용은 새 버전으로 저장, 되돌리기도 새 버전
- 집중 편집 · 내용만 꺼내 AI가 고치고 원본 모양 그대로 반영해 새 버전
- 표시 · 동그라미가 캡처되어 다음 질문에 이미지로 전달, 완료하면 표시가 지워짐
- 보기 도구 · 끝과 처음으로 스크롤하고 현재 쪽만 다시 읽는다. 찾기와 확대는 문서를 바꾸지 않는다
- 표 채우기 · 같은 열의 글꼴·크기·굵기·기울임·색을 따르고 한 번에 되돌린다
- PDF · 저장 전 내용까지 PDF로 만들어 문서 폴더에 저장하고 결과 창 열기
- IPC · bytes, overrides, events, one-shot handlers and unknown channels
- Docs · build and open a synthetic DOCX in the Korean editor
- Slides browser · three thumbnails, visible title, type and save
- 슬라이드 창 · 한국어로 열고 보기와 편집에서 같은 화면과 선택한 쪽을 유지한다
- 슬라이드 창 · 단축키, 머리줄, 리본 저장과 원본 복원
- 슬라이드 창 · 현재 화면, 이동과 순환 찾기, 실시간 편집과 한 번의 저장
- 슬라이드 창 · 집중 편집과 PDF 내보내기
- 문서 창 · 합성 문서를 한국어로 열고 외부 요청과 오류가 없다
- 보기와 편집 · 같은 첫 쪽, 리본과 입력 가능 여부만 전환
- Cmd+S, 머리줄과 리본 저장 · 각각 새 버전을 만들고 원본과 내용을 보관
- AI · 현재 쪽과 스크린샷, 즉시 편집과 작업 목록, 다시 열지 않고 버전 저장
- 보기 도구 · 현재 쪽에서 이동, 찾아 선택과 순환, 배율 변경은 저장하지 않는다
- 표 채우기 · 빈 칸은 같은 열의 글꼴·크기·굵기·색을 따른다
- doc · 문서를 열고 DOCX로 저장
- odt · 문서를 열고 DOCX로 저장
- 집중 편집 · 내용 반영과 PDF 내보내기
- hwp → PDF · 한글 검색, 세로·가로 혼합, 기존 파일 보존
- hwpx → PDF · 한글 검색, 세로·가로 혼합, 기존 파일 보존
- JSON 보기 전용 · 태그 문자열은 실행되지 않음
- 바로 수정 모드 · 저장 전후 원문과 편집본의 연속성

### Chromium 미리보기 그림 누락 2개

- hwp · 교정한 첫 쪽의 미리보기 문구와 그림 갱신
- hwpx · 교정한 첫 쪽의 미리보기 문구와 그림 갱신

### 로컬 HTTP 서버 바인드 제한 1개

- 명시적인 한글 열기 요청만 창 열기를 한 번 호출한다

### 선택 검사 미설정(DOC_HANGUL_FIXTURE, DOC_LIVE_MODEL) 2개

- 외부 양식의 모든 쪽 표시와 사본 교정
- 로컬 모델 · 표시된 한글 원문과 수정 요청을 함께 받아 새 버전 열기
