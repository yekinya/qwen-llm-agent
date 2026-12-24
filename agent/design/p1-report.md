# P1 오너 말투 검수 기록

2026-12-21 · [동작 원리와 지시문 네 가지](../../doc/tech/persona.md) · [설정](../../config/README.md)

## 같은 조건의 전후 비교

| 항목 | 시작 시점 | 변경 후 |
|---|---:|---:|
| Node 전체 | 396 | 478 |
| 통과 | 316 | 398 |
| 실패 | 73 | 73 |
| 건너뜀 | 7 | 7 |
| Python 전체 | 49 | 49 |
| 통과 | 46 | 46 |
| 오류 | 3 | 3 |

테스트 이름과 중복 횟수를 비교했다. 새 실패 0건, 사라진 실패 0건이다. 개인화 테스트 82개가 모두 통과했다. 신호 예문 54개, 대화 12개, 16가지 축 조합, 반복·완화·복귀, 가짜 편집기와 시간 제한, 손상 파일과 권한, 실제 OpenClaude 어댑터에 주입한 가짜 게이트웨이와 외부 요청을 확인했다.

기존 전체 테스트는 agent 폴더에서 Node의 --test --test-concurrency=2 tests/**/*.test.mjs와 Python의 -I -m unittest discover -s tests -p 'test_*.py'로 실행했다. Node 경로 앞에 /opt/homebrew/bin을 추가했다. 실제 서비스와 개인 자료를 건드리지 않도록 양쪽 모두 별도 임시 HOME과 QWEN_HUB_HOME을 사용했다. Node는 NODE_OPTIONS로 실제 세션 시작, screen, 키체인·GUI 등 일부 자식 명령을 차단했다. 브라우저 흐름 테스트는 루프백 수신 제한 뒤 대기해 양쪽 모두 파일 시작 12초 뒤 종료하도록 했다. 중첩 sandbox-exec, 소켓, 명령 차단 등 여러 제약이 반영된 결과다. 실제 서비스 환경의 통과율은 따로 검수해야 한다.

Bun 번들 빌드와 bash -n, Node 평가 스크립트 구문 검사를 통과했다. libsandbox의 sandbox_compile_string으로 임시 경로를 지정해 workspace, workspace와 tool-access 조합, full-access 각각에 model.sb를 덧붙여 컴파일했다. 실제 프로필 적용과 엔진 평가는 수행하지 않았다.

## 변경 범위

| 구분 | 파일 |
|---|---|
| 새 설정·사전 | config/persona.json, agent/defaults/persona/{signals,dialects,lexicon}.json |
| 새 모듈 | agent/openclaude/src/local/persona/{config,context,directive,scorecard,session,signals,store,vocabulary,voice}.mjs |
| 새 도구 | agent/tools/persona/{cli,eval,evaluation}.mjs |
| 새 검증 | agent/tests/persona/{boundary,evaluation,scorecard,signals,store,voice}.test.mjs, {dialogues,settings,signals}.json |
| 새 문서 | doc/tech/persona.md, agent/design/p1-report.md |
| 기존 실행·저장 경로 | agent/bin/qwen-local-cli.sh, agent/model/model-options.mjs, agent/model/gateway/{codes.json,server.mjs}, agent/sandbox/model.sb |
| 기존 프로젝트 모듈 | agent/openclaude/src/local/{taskReview.ts,koreanReview.mjs} |
| OpenClaude 기반 소스 | agent/openclaude/src/query.ts, services/api/openaiShim.ts, services/tools/toolExecution.ts, utils/processUserInput/processUserInput.ts (모두 src 기준) |
| 기존 문서 | AGENTS.md의 링크 대상 agent.md, config/README.md, doc/tech/model-protocol.md |
| 빌드 산출물 | agent/openclaude/dist/cli.mjs, cli.mjs.map |

기반 소스 네 파일은 현재 작업 트리에서만 변경했다. 원본이 고정된 별도 체크아웃이 없어 오버레이 매니페스트는 편집하지 않았다. 기존 불일치 일곱 항목의 정합성도 이번에 재검증하지 않았다.

## 전후 동일한 실패 목록

실행 시간이 붙은 이름에서는 시간만 제거했다. 모델 출력, 원문 대화, 인증 정보와 임시 경로가 포함될 수 있는 오류 본문은 옮기지 않았다.

### Node 73건

1. collect using the search field, skip ads and untrusted links and retain verifiable matches
2. document module renders six formats with safe text in spreadsheets and HTML
3. one consent connects Gmail, Drive, Calendar, Contacts and Tasks; the token never reaches the session
4. a service the owner unticked at consent is reported as not granted, the others still work
5. the host finds a downloaded desktop client, connects once, keeps the token, and lends it to the life plugins
6. tests/browser/browser-flow.test.mjs
7. headless CLI saves lossless ordered key-down, release, click and scroll evidence
8. the page can be saved as a PDF beside the screenshots
9. a page error retains its screenshot and cannot count as success
10. developer session uses the authenticated host service for status and capture
11. a shopping task goes on from page to page in one hidden work browser, and adds to the cart once
12. an idle work browser keeps the site visited and closes after the idle time
13. a blocked storefront can only offer labeled public direct links, never downgrade login
14. OS policy keeps the owner's files outside the project undeletable in every mode, and full access spares only tool locations
15. invalid web pages fail the browser gate while a responsive page passes
16. a single low-poly draw fails 3D review even with an animated gradient
17. the login runner handles one form, ID first, a code, an approval, a refusal and silence
18. the host keeps a login only after the site accepted it, encrypts the state, and drops a refused login
19. a site that asks for a human check or turns the windowless browser away is handed to the owner in a window
20. a site whose check refuses automated browsers is handed to the owner's own browser, with nothing attached while they log in
21. the owner's own browser is started without any remote control mark
22. the owner can log in themselves: the window opens with nothing filled in and waits for them
23. the owner's own login is not called done on an account-help page or while they sign in through another site
24. tests/core/catalog.test.mjs
25. installed CLI recovers after a prior summary and a large batch, preserves a pending prompt on resume
26. registered skills, plugin commands and a blocking submit hook reach the normal CLI
27. a version reopens its own files and session state
28. interactive terminal asks for a missing install target
29. a paired phone job sees its prompt and completes from a DM choice in the built interactive CLI
30. resumed high-usage conversation compacts automatically and continues the current request
31. installed qwen version and help use local product and model names
32. loopback control authenticates every operation and rejects cross-session results
33. the CLI replies only to the correlated DM turn and suppresses mixed-turn content
34. installed CLI submits two Read calls in one turn and honors a Read denial
35. local settings import once and subsequent CLI writes use .agent
36. idle layout migration preserves session and cache inodes and is repeatable
37. open legacy client keeps its paths until exit while new clients share the same data
38. migration resumes after a forwarding link was staged but not swapped
39. project records keep their contents and directory identity across concurrent clients and restarts
40. Git worktree permits local deletes and commits, rejects deletion outside including compounds and links
41. two real HTTP gateways share one Unix core, migrate legacy and append bots without saving secrets in metadata
42. approved projects both evaluate the broadcast, only one queues and responds, ambiguity uses single-use phone buttons
43. controls stay with their job, reload keeps grants, session switch, close and token rotation isolate projects
44. built CLI shows and selects a shared bot with keyboard
45. new subscription supersedes a duplicate window, stale choices cannot cross sessions, grants are bot scoped
46. a real polling adapter delivers a queued reply after another project reloads the same token
47. installed CLI exposes local usage and rejects unavailable commands and explicit unsupported tools
48. shell child processes stay within the selected workspace
49. qwen finds global tools through PATH, reads external files and blocks external changes
50. OpenClaude의 도구 시작과 텍스트 조각마다 다음 줄을 쓰기 전에 별도 응답을 전달한다
51. 변경 수신, 격리된 작업 폴더와 허용 도구, 본문 제외 색인, 즉시 전송, 상주 세션 재사용
52. 대화 MCP가 유효한 제안만 모으고 실제 변경 도구는 실행하지 않는다
53. 패널 대화에서 색인 토큰을 검색과 작성 제안에 쓰고 수신 주소는 오너에게만 복원한다
54. 패널의 허브 세션이 일반 도구 결과를 보호하고 200자 경계와 여러 조각에 걸친 주소만 복원한다
55. 세션 MCP 클라이언트는 읽기와 제안만 보며 취소한 세션은 다시 호출할 수 없다
56. 읽기 화면 작업에는 제안을 받지 않고 부분 메시지가 없는 답장도 한 번만 전달한다
57. 슬롯 대기 중 배치보다 먼저 예약하고 실행 중 취소는 해당 프로세스만 끝낸다
58. recall documents는 허브가 없으면 파일이 있어도 0건을 보고한다
59. 헤드리스 메인은 유휴 슬롯에서 한 번만 시작하고 성공한 묶음만 기록한다
60. the host finds keys, asks only when none opens the server, keeps what worked and drops what was refused
61. OAuth uses owner consent, loopback state, PKCE, verified refresh and a minimal API probe
62. mask owner input at entry, not on a best-effort model response
63. headless account reader confines a real form POST to a single approved path, fails closed on challenges
64. current directory launcher, two worktrees and separate threads in one worktree
65. legacy worktree reopens without moving its edited files
66. interactive footer shows each main immediately followed by its workers, before model information
67. local worker enforces its main read policy and writes only its own files
68. git worker enforces its main read policy and writes only its own files
69. local snapshot merges independent edits, renamed subtrees, links and binary files incrementally
70. overlapping changes leave the batch intact and merge can be retried
71. git mode copies the working directory, including uncommitted and untracked files
72. case-only renames retain the requested spelling on macOS
73. the main prompt creates a live worktree and appends subsequent work to the same session

### Python 3건

1. test_display_fallback_and_ephemeral_http_headers (apps.test_life.LifeTests)
2. test_host_routes (apps.test_workbench_disk.BridgeTests)
3. test_tokens_are_distinct_and_attempt_is_consumed_on_failure (privacy.test_private_vault.OwnerBroker)
