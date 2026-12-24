# R1 정리 및 검증 결과

[오너 설정](../../config/README.md) · [모델 설정](../../config/models.json) · [137개 이동 경로, 이동 전 참조와 전달 스텁](r1-inventory.md)

## 구조

저장소 루트에서 깊이 2까지의 주요 경로다. 실행 파일, 외부 소스와 런타임 데이터는 원래 위치에 있다.

```text
geurim-agent/
├── config/
│   ├── README.md
│   ├── models.json
│   ├── profile.json
│   └── settings.json
├── agent/
│   ├── core/      model/     session/   worktree/
│   ├── sandbox/   overlay/   defaults/  tools/
│   ├── google/    catalog/   plugins/   tests/
│   ├── addons/    bin/       branding/  hub/
│   ├── knowledge/ life/      messenger/ native/
│   ├── openclaude/ private/  ui/        upstream/  visual/
│   ├── design/    README.md
│   └── 외부 실행 경로용 스텁 9개
├── doc/
├── log/
├── models/
├── runtime/
└── run.sh
```

| 이동 전 묶음 | 이동 후 | 파일 수 |
|---|---|---:|
| agent/defaults의 JSON | config/ | 3 |
| agent 루트의 실행기, 모델, 세션, 워크트리 | agent/core/, model/, session/, worktree/ | 22 |
| agent 루트의 프로필, 오버레이, 설치 도구 | agent/sandbox/, overlay/, catalog/ | 6 |
| agent/access, diagnose, recall | agent/tools/ 아래 기존 폴더 | 5 |
| agent/private의 Google 계정 모듈 | agent/google/account.py | 1 |
| 문서 플러그인 루트의 구현 | agent/plugins/documents/src/ | 17 |
| 메일 플러그인 루트의 테스트 | agent/plugins/mail/test/ | 3 |
| 디스크 플러그인 루트의 구현 | agent/plugins/disk/src/ | 3 |
| agent/tests 루트의 테스트 | agent/tests/{model,hub,session,privacy,browser,knowledge,apps,core}/ | 77 |

### 배치 결정

- 문서 플러그인은 기존 역할별 디렉터리를 유지했다. MCP·훅·웹 자산과 포맷별 모듈이 각각 독립되어 있고 게이트와 엔진도 함께 이동할 필요가 없었다. 설치된 훅과의 호환을 위해 루트의 intake.mjs는 src로 넘긴다.
- 연락처 루트의 SKILL.md는 구버전이었다. [skills 쪽](../plugins/contacts/skills/contacts/SKILL.md)에는 로컬 앱 우선, 외부 서비스 사용 조건·이유 안내, 허브 접두어와 전체 검색 도구 이름이 추가되어 있다. 조회·변경 승인과 동기화 절차는 유지된다. 이 버전만 남겼다.
- 허브와 문서를 함께 검사하는 테스트는 hub, 워크트리·스레드는 session, 계정 인증·접근은 privacy, Google 앱과 디스크는 apps로 분류했다. 테스트 파일 77개는 Node 69개와 Python 8개다. fixtures의 위치는 그대로다.
- 임시 인덱스를 사용한 이유와 각 스텁의 제거 시점은 [참조 목록](r1-inventory.md)에 적었다. 원본 Git 인덱스에는 이동이 스테이징되지 않았다. 기존 변경과 미추적 파일은 이동 전 작업 트리를 기준으로 대조했다.

## 경로 변경 집계

기존 파일 189개에서 경로, 허용 규칙 또는 체크섬이 달라진 비어 있지 않은 줄 678개를 셌다. 한 줄에 경로가 여럿이면 한 건으로 집계했다. 순수 이동, 새 안내 문서, 스텁 본문과 테스트 검색용 파일은 제외했다. 테스트의 import는 테스트에, 샌드박스 인자는 Seatbelt에 포함했다.

| 종류 | 변경 줄 |
|---|---:|
| 문서·빌드 안내 | 77 |
| 셸 실행 경로 | 21 |
| Seatbelt 규칙·인자 | 29 |
| JS·TS import | 95 |
| Python 경로·모듈 | 18 |
| JS·TS 경로 문자열 | 12 |
| JS·TS URL·기준 디렉터리 | 22 |
| 오버레이 SHA-256 | 4 |
| 오버레이 import | 4 |
| 오버레이 도구 | 1 |
| 플러그인 훅 JSON | 1 |
| 테스트 경로 | 394 |

이동 전과 동일한 범위에서 추적·미추적 파일을 다시 검색했다. 이전 경로를 기록하는 R1 문서는 검색에서 뺐다. 도구 경로의 공통 뒷부분과 같은 폴더에 있는 파일의 상대 경로를 확인하고 나니 남은 옛 경로는 workspace.sb에서 전달 스텁을 읽기 위한 5개뿐이다. 스텁 관련 참조를 제외하면 **0건**이다. 이동 전후의 상대 경로 664개를 대조했고, 새 파일과 전달 대상, 셸 문법, 플러그인 선언 및 Seatbelt의 경로와 인자도 점검했다.

## 테스트 결과

각 칸은 **전체 / 통과 / 실패·오류 / 취소 / 건너뜀** 순서다. 606건 중 490건 통과, 103건 실패·오류, 4건 취소, 9건 건너뜀으로 세 시점 모두 동일했다. 이동한 경로를 제외하고 파일명과 테스트 이름으로 비교했다.

| 검사 | 이동 전 | 코어 정리 후 | 패키지 정리 후 | 새 실패 |
|---|---|---|---|---:|
| Node 하네스 | 396 / 321 / 64 / 4 / 7 | 396 / 321 / 64 / 4 / 7 | 396 / 321 / 64 / 4 / 7 | 0 |
| Python 하네스 전체 | 46 / 43 / 3 / 0 / 0 | 46 / 43 / 3 / 0 / 0 | 46 / 43 / 3 / 0 / 0 | 0 |
| 문서 npm test | 133 / 95 / 36 / 0 / 2 | 133 / 95 / 36 / 0 / 2 | 133 / 95 / 36 / 0 / 2 | 0 |
| 메일 Node | 20 / 20 / 0 / 0 / 0 | 20 / 20 / 0 / 0 / 0 | 20 / 20 / 0 / 0 / 0 | 0 |
| 메일 Python | 11 / 11 / 0 / 0 / 0 | 11 / 11 / 0 / 0 / 0 | 11 / 11 / 0 / 0 / 0 | 0 |

- 이동 전과 1단계에는 tests 바로 아래의 Node 테스트를 실행했다. 2단계에는 agent에서 `node --test tests/**/*.test.mjs`를 실행했다. 문서 플러그인은 해당 패키지에서 `npm test`를 실행했다. Node와 npm의 PATH 앞에 /opt/homebrew/bin을 뒀다.
- `python3 -I -m unittest discover -s tests -p 'test_*.py'`는 기존 파일명으로 41건을 찾아 39건 통과, 2건 오류였다. 디스크 파일을 별도 패턴으로 실행한 5건은 4건 통과, 1건 오류였다. 두 단계를 마친 뒤 상대 링크를 추가해 지정 명령 한 번으로 46건을 확인했다. 늘어난 오류 한 건은 기존 개별 실행에서도 발생한 test_host_routes다.
- Node 하네스 전체는 각 시점의 임시 복사본에서 실행했다. 실제 서버 기동 직전에 복사본의 셸을 종료하고 임시 HOME과 연결 제한을 사용했다. 엔진 전환 단위 테스트는 서버 코드를 모듈로 읽고 모의 객체로 실행했다. 실제 모델 서버와 외부 네트워크를 쓰는 통합 동작은 확인하지 않았다.
- 환경 제한에는 루프백·Unix 소켓, Chromium 실행, 중첩 sandbox-exec, 서버 실행 차단과 Node 하네스 복사본의 .local 미포함이 있다. .local이 필요한 연락처와 허브 문서 세션을 별도로 원래 자산에 연결해 세 시점 모두 15건 중 12건 통과, 3건 건너뜀, 실패 0건을 확인했다. 전체 비교표는 최초 실행 결과를 유지했다.
- 실제 작업 트리에서 모델 설정·옵션, 배너, 저장 위치, recall과 허브 프록시를 다시 검사해 42건 모두 통과했다. 임시 프로젝트에서 기존 실행기와 이벤트 진입점, 수명 주기 훅 5개의 새 경로, 프로필·권한 최초 복사 및 보존, 스레드 등록, 문서 훅, doc·recall·access 경로도 확인했다.
- 세 시점 모두 run.sh, agent/bin/qwen-local-cli.sh, agent/bin/qwen의 Bash 문법 검사가 통과했다. 설정 JSON 3개와 `python3 -I agent/model/model_config.py serve-args`의 출력은 이동 전과 바이트 단위로 일치했다. 출력은 NUL로 구분된 35개 항목, 431바이트이며 SHA-256은 `df0caa731502c7c7a8895b220bc93c0e3a73e1854f22561d6b127a9f399d9717`이다.
- config는 작업 폴더에 포함될 때도 쓰기와 하드 링크를 금지했다. 프로필의 경로와 매개변수를 정적으로 확인했다. 이 환경에서 중첩 Seatbelt 실행이 막혀 실제 차단 효과까지 확인할 수 없었다.

## OpenClaude

`cd agent/openclaude && ../bin/bun run scripts/build.ts`가 성공했다. 매니페스트에서 경로가 바뀐 openaiShim.ts, providerConfig.ts, autoCompact.ts, compact.ts의 import와 SHA-256을 갱신했다. 이동 전 소스에 대한 변경분을 오버레이 도구의 changes와 restore로 복원해 네 파일과 일치함을 확인했다.

고정 커밋 `1c53a5ef9dada8261114c2f8c87792305c7a58ef`의 깨끗한 Git 체크아웃이 없어 전체 check는 원본 검증에서 중단됐다. 기존 매니페스트 83개 중 76개는 이동 전후 모두 체크섬 및 교체 줄이 일치했다. 아래 7개는 이동 전부터 체크섬이 달라 이번에 소스와 매니페스트를 그대로 두었다.

- `src/components/permissions/AskUserQuestionPermissionRequest/AskUserQuestionPermissionRequest.tsx`
- `src/components/permissions/AskUserQuestionPermissionRequest/QuestionView.tsx`
- `src/components/permissions/BashPermissionRequest/BashPermissionRequest.tsx`
- `src/query.ts`
- `src/services/tools/toolExecution.ts`
- `src/tools/AskUserQuestionTool/AskUserQuestionTool.tsx`
- `src/utils/permissions/permissions.ts`

## 기준과 두 단계에서 공통으로 실패하거나 취소된 검사

실패·취소 목록은 세 시점 모두 일치했다. 행마다 최종 파일 위치와 테스트 이름을 적었다. 하네스 경로는 agent 기준, 문서 경로는 agent/plugins/documents 기준이다.

### Python 하네스

| 파일 | 세 시점 모두 발생한 소켓 권한 오류 |
|---|---|
| `tests/apps/test_life.py` | test_display_fallback_and_ephemeral_http_headers |
| `tests/privacy/test_private_vault.py` | test_tokens_are_distinct_and_attempt_is_consumed_on_failure |
| `tests/apps/workbench_disk_test.py` | test_host_routes |

### Node 하네스

| 파일 및 줄 | 검사 | 세 시점 공통 결과 |
|---|---|---|
| `tests/privacy/access.test.mjs:62` | the host finds keys, asks only when none opens the server, keeps what worked and drops what was refused | 실패 |
| `tests/browser/browser-flow.test.mjs:132` | a flow needs a local target and a stored value for every login it names | 시간 초과 |
| `tests/browser/browser-flow.test.mjs:195` | a part of a page can be looked at alone, and the page scrolled | 시간 초과 |
| `tests/browser/browser-flow.test.mjs:43` | a person-like flow logs in with a form POST, keeps its cookie across menus and checks the result | 시간 초과 |
| `tests/browser/browser-flow.test.mjs:83` | a stored login is typed by the host and never appears in the result, the picture or the saved report | 시간 초과 |
| `tests/browser/browser-flow.test.mjs:218` | a work browser that has to be a real window stays hidden and keeps working | 실패 |
| `tests/browser/browser.test.mjs:109` | a page error retains its screenshot and cannot count as success | 실패 |
| `tests/browser/browser.test.mjs:118` | developer session uses the authenticated host service for status and capture | 실패 |
| `tests/browser/browser.test.mjs:67` | headless CLI saves lossless ordered key-down, release, click and scroll evidence | 실패 |
| `tests/browser/browser.test.mjs:94` | the page can be saved as a PDF beside the screenshots | 실패 |
| `tests/core/catalog.test.mjs:1` | catalog.test.mjs 파일 실행 | 실패 |
| `tests/core/compact-recovery.test.mjs:65` | installed CLI recovers after a prior summary and a large batch, preserves a pending prompt on resume | 실패 |
| `tests/apps/contacts.test.mjs:201` | 메일과 캘린더에서 주소록 원본 테이블을 열지 않는다 | 실패 |
| `tests/apps/contacts.test.mjs:207` | 테스트를 포함한 메일 트리에서 주소록 테이블명과 앱 간 모듈 import 금지 | 실패 |
| `tests/apps/contacts.test.mjs:176` | 프로필마다 식별자와 번들을 분리하고 두 진입점에서 빌드 설정을 확인한다 | 실패 |
| `tests/apps/desktop.test.mjs:67` | collect using the search field, skip ads and untrusted links and retain verifiable matches | 실패 |
| `tests/apps/desktop.test.mjs:95` | document module renders six formats with safe text in spreadsheets and HTML | 실패 |
| `tests/core/extensions.test.mjs:62` | a version reopens its own files and session state | 실패 |
| `tests/core/extensions.test.mjs:22` | registered skills, plugin commands and a blocking submit hook reach the normal CLI | 실패 |
| `tests/apps/google.test.mjs:46` | a service the owner unticked at consent is reported as not granted, the others still work | 실패 |
| `tests/apps/google.test.mjs:14` | one consent connects Gmail, Drive, Calendar, Contacts and Tasks; the token never reaches the session | 실패 |
| `tests/apps/google.test.mjs:59` | the host finds a downloaded desktop client, connects once, keeps the token, and lends it to the life plugins | 실패 |
| `tests/hub/hub-document-session.test.mjs:101` | 메모리 · 문서 패널 → 변경 피드 → 가짜 qwen의 MCP 편집·화면 검증 → assistant_reply | 실패 |
| `tests/core/install-choice.test.mjs:101` | a paired phone job sees its prompt and completes from a DM choice in the built interactive CLI | 실패 |
| `tests/core/install-choice.test.mjs:66` | interactive terminal asks for a missing install target | 실패 |
| `tests/core/intake.test.mjs:82` | resumed high-usage conversation compacts automatically and continues the current request | 실패 |
| `tests/browser/live-browser.test.mjs:24` | a shopping task goes on from page to page in one hidden work browser, and adds to the cart once | 실패 |
| `tests/browser/live-browser.test.mjs:96` | an idle work browser keeps the site visited and closes after the idle time | 실패 |
| `tests/core/local-ui.test.mjs:25` | installed qwen version and help use local product and model names | 실패 |
| `tests/core/messenger.test.mjs:128` | loopback control authenticates every operation and rejects cross-session results | 실패 |
| `tests/core/messenger.test.mjs:150` | the CLI replies only to the correlated DM turn and suppresses mixed-turn content | 실패 |
| `tests/core/native-batch.test.mjs:73` | installed CLI submits two Read calls in one turn and honors a Read denial | 실패 |
| `tests/browser/naver.test.mjs:31` | a blocked storefront can only offer labeled public direct links, never downgrade login | 실패 |
| `tests/privacy/oauth.test.mjs:10` | OAuth uses owner consent, loopback state, PKCE, verified refresh and a minimal API probe | 실패 |
| `tests/core/paste-settings.test.mjs:25` | local settings import once and subsequent CLI writes use .agent | 실패 |
| `tests/privacy/privacy.test.mjs:100` | headless account reader confines a real form POST to a single approved path, fails closed on challenges | 실패 |
| `tests/privacy/privacy.test.mjs:11` | mask owner input at entry, not on a best-effort model response | 실패 |
| `tests/browser/quality.test.mjs:76` | OS policy keeps the owner's files outside the project undeletable in every mode, and full access spares only tool locations | 실패 |
| `tests/browser/quality.test.mjs:142` | a single low-poly draw fails 3D review even with an animated gradient | 실패 |
| `tests/browser/quality.test.mjs:122` | invalid web pages fail the browser gate while a responsive page passes | 실패 |
| `tests/model/runtime-profile.test.mjs:94` | built CLI routes a complete turn through the selected local profile | 실패 |
| `tests/browser/site-login.test.mjs:136` | a site that asks for a human check or turns the windowless browser away is handed to the owner in a window | 실패 |
| `tests/browser/site-login.test.mjs:260` | a site whose check refuses automated browsers is handed to the owner's own browser, with nothing attached while they log in | 실패 |
| `tests/browser/site-login.test.mjs:65` | the host keeps a login only after the site accepted it, encrypts the state, and drops a refused login | 실패 |
| `tests/browser/site-login.test.mjs:32` | the login runner handles one form, ID first, a code, an approval, a refusal and silence | 실패 |
| `tests/browser/site-login.test.mjs:329` | the owner can log in themselves: the window opens with nothing filled in and waits for them | 실패 |
| `tests/browser/site-login.test.mjs:298` | the owner's own browser is started without any remote control mark | 실패 |
| `tests/browser/site-login.test.mjs:397` | the owner's own login is not called done on an account-help page or while they sign in through another site | 실패 |
| `tests/core/task-review.test.mjs:78` | Git worktree permits local deletes and commits, rejects deletion outside including compounds and links | 실패 |
| `tests/core/telegram-core.test.mjs:243` | a real polling adapter delivers a queued reply after another project reloads the same token | 실패 |
| `tests/core/telegram-core.test.mjs:102` | approved projects both evaluate the broadcast, only one queues and responds, ambiguity uses single-use phone buttons | 실패 |
| `tests/core/telegram-core.test.mjs:173` | built CLI shows and selects a shared bot with keyboard | 실패 |
| `tests/core/telegram-core.test.mjs:142` | controls stay with their job, reload keeps grants, session switch, close and token rotation isolate projects | 실패 |
| `tests/core/telegram-core.test.mjs:214` | new subscription supersedes a duplicate window, stale choices cannot cross sessions, grants are bot scoped | 실패 |
| `tests/core/telegram-core.test.mjs:78` | two real HTTP gateways share one Unix core, migrate legacy and append bots without saving secrets in metadata | 실패 |
| `tests/session/threads.test.mjs:57` | current directory launcher, two worktrees and separate threads in one worktree | 실패 |
| `tests/session/threads.test.mjs:178` | git worker enforces its main read policy and writes only its own files | 실패 |
| `tests/session/threads.test.mjs:89` | interactive footer shows each main immediately followed by its workers, before model information | 실패 |
| `tests/session/threads.test.mjs:79` | legacy worktree reopens without moving its edited files | 실패 |
| `tests/session/threads.test.mjs:178` | local worker enforces its main read policy and writes only its own files | 실패 |
| `tests/core/token-usage.test.mjs:52` | installed CLI exposes local usage and rejects unavailable commands and explicit unsupported tools | 실패 |
| `tests/core/workspace.test.mjs:42` | qwen finds global tools through PATH, reads external files and blocks external changes | 실패 |
| `tests/core/workspace.test.mjs:9` | shell child processes stay within the selected workspace | 실패 |
| `tests/session/worktree-merge.test.mjs:79` | case-only renames retain the requested spelling on macOS | 실패 |
| `tests/session/worktree-merge.test.mjs:61` | git mode copies the working directory, including uncommitted and untracked files | 실패 |
| `tests/session/worktree-merge.test.mjs:19` | local snapshot merges independent edits, renamed subtrees, links and binary files incrementally | 실패 |
| `tests/session/worktree-merge.test.mjs:44` | overlapping changes leave the batch intact and merge can be retried | 실패 |
| `tests/session/worktree-session.test.mjs:13` | the main prompt creates a live worktree and appends subsequent work to the same session | 실패 |

### 문서 플러그인

| 파일 및 줄 | 검사 | 세 시점 공통 결과 |
|---|---|---|
| `test/editing.test.mjs:55` | PDF 빈칸 · 질문 모드, 연월과 이름, 제안 위치, 적용 및 원본 유지 | 실패 |
| `test/editing.test.mjs:149` | PDF 제안을 직접 편집으로 인계하고 취소해도 원본 보존 | 실패 |
| `test/editing.test.mjs:114` | Word · 본문 표에서 직사각형 병합 후 텍스트와 형태 확인 | 실패 |
| `test/editing.test.mjs:31` | 연속 보기 · 스크롤, 쪽 바로가기, 여러 쪽의 직접 수정 유지 | 실패 |
| `test/hangul-window.test.mjs:213` | AI · 할 일 목록(완료/실패)만 보이고 고친 내용은 새 버전으로 저장, 되돌리기도 새 버전 | 실패 |
| `test/hangul-window.test.mjs:384` | PDF · 저장 전 내용까지 PDF로 만들어 문서 폴더에 저장하고 결과 창 열기 | 실패 |
| `test/hangul-window.test.mjs:150` | hwp · 보기는 읽기 전용, 편집에서 입력·저장, 저장마다 새 버전, 밖에서 바뀐 최신본도 보관 | 실패 |
| `test/hangul-window.test.mjs:150` | hwpx · 보기는 읽기 전용, 편집에서 입력·저장, 저장마다 새 버전, 밖에서 바뀐 최신본도 보관 | 실패 |
| `test/hangul-window.test.mjs:313` | 보기 도구 · 끝과 처음으로 스크롤하고 현재 쪽만 다시 읽는다. 찾기와 확대는 문서를 바꾸지 않는다 | 실패 |
| `test/hangul-window.test.mjs:257` | 집중 편집 · 내용만 꺼내 AI가 고치고 원본 모양 그대로 반영해 새 버전 | 실패 |
| `test/hangul-window.test.mjs:199` | 표 · 입력 탭의 표 칸 고르기로 표를 넣으면 표 상황 탭이 나온다 | 실패 |
| `test/hangul-window.test.mjs:350` | 표 채우기 · 같은 열의 글꼴·크기·굵기·기울임·색을 따르고 한 번에 되돌린다 | 실패 |
| `test/hangul-window.test.mjs:292` | 표시 · 동그라미가 캡처되어 다음 질문에 이미지로 전달, 완료하면 표시가 지워짐 | 실패 |
| `test/hangul.test.mjs:192` | hwp · 교정한 첫 쪽의 미리보기 문구와 그림 갱신 | 실패 |
| `test/hangul.test.mjs:192` | hwpx · 교정한 첫 쪽의 미리보기 문구와 그림 갱신 | 실패 |
| `test/integration.test.mjs:44` | 명시적인 한글 열기 요청만 창 열기를 한 번 호출한다 | 실패 |
| `test/office-shim.test.mjs:137` | Docs · build and open a synthetic DOCX in the Korean editor | 실패 |
| `test/office-shim.test.mjs:98` | IPC · bytes, overrides, events, one-shot handlers and unknown channels | 실패 |
| `test/office-slides.test.mjs:169` | Slides browser · three thumbnails, visible title, type and save | 실패 |
| `test/office-window-slides.test.mjs:150` | 슬라이드 창 · 단축키, 머리줄, 리본 저장과 원본 복원 | 실패 |
| `test/office-window-slides.test.mjs:228` | 슬라이드 창 · 집중 편집과 PDF 내보내기 | 실패 |
| `test/office-window-slides.test.mjs:112` | 슬라이드 창 · 한국어로 열고 보기와 편집에서 같은 화면과 선택한 쪽을 유지한다 | 실패 |
| `test/office-window-slides.test.mjs:187` | 슬라이드 창 · 현재 화면, 이동과 순환 찾기, 실시간 편집과 한 번의 저장 | 실패 |
| `test/office-window.test.mjs:181` | AI · 현재 쪽과 스크린샷, 즉시 편집과 작업 목록, 다시 열지 않고 버전 저장 | 실패 |
| `test/office-window.test.mjs:140` | Cmd+S, 머리줄과 리본 저장 · 각각 새 버전을 만들고 원본과 내용을 보관 | 실패 |
| `test/office-window.test.mjs:307` | doc · 문서를 열고 DOCX로 저장 | 실패 |
| `test/office-window.test.mjs:307` | odt · 문서를 열고 DOCX로 저장 | 실패 |
| `test/office-window.test.mjs:71` | 문서 창 · 합성 문서를 한국어로 열고 외부 요청과 오류가 없다 | 실패 |
| `test/office-window.test.mjs:213` | 보기 도구 · 현재 쪽에서 이동, 찾아 선택과 순환, 배율 변경은 저장하지 않는다 | 실패 |
| `test/office-window.test.mjs:107` | 보기와 편집 · 같은 첫 쪽, 리본과 입력 가능 여부만 전환 | 실패 |
| `test/office-window.test.mjs:318` | 집중 편집 · 내용 반영과 PDF 내보내기 | 실패 |
| `test/office-window.test.mjs:296` | 표 채우기 · 빈 칸은 같은 열의 글꼴·크기·굵기·색을 따른다 | 실패 |
| `test/print.test.mjs:28` | hwp → PDF · 한글 검색, 세로·가로 혼합, 기존 파일 보존 | 실패 |
| `test/print.test.mjs:28` | hwpx → PDF · 한글 검색, 세로·가로 혼합, 기존 파일 보존 | 실패 |
| `test/window.test.mjs:20` | JSON 보기 전용 · 태그 문자열은 실행되지 않음 | 실패 |
| `test/window.test.mjs:52` | 바로 수정 모드 · 저장 전후 원문과 편집본의 연속성 | 실패 |
