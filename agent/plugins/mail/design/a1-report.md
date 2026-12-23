# A1 메일 엔진 검수 기록

## 적용 범위

- 앱은 화면에 보이지 않는 `engine` 웹뷰에서 DB를 열고 명령을 기다린다. `--engine`과 `--hidden`은 사용자 창을 열지 않는다. `--window=`는 창 선택만 처리한다. 메일 창이나 트레이에서 수동으로 확인할 수 있다.
- 앱 시작과 창 열기에서 동기화, IDLE, 폴링, 큐 반복, 미루기·예약 발송·후속 작업·번들 확인을 시작하지 않는다. `sync_run`이 오프라인 큐를 처리한 뒤 한 번 동기화한다. 실시간 감시는 임대 만료와 중지 요청에 종료한다. IDLE 미지원 계정은 허브의 갱신이나 동기화 요청 때 확인한다.
- 메일 동기화에서 CalDAV 동기화와 연락처 수집을 제거했다. 수신·발신 주소, 읽음과 깃발, 이동, 삭제, 작성, 동기화, 계정 변경을 피드로 전달한다. 작성 중 편집은 5초간 합치며 본문은 앞 200자까지 기록한다.
- 마이그레이션 29는 `CREATE IF NOT EXISTS` 형식으로 테이블, 인덱스, 트리거를 만든다. 피드는 최근 30일 내 최대 10만 건을 유지한다. 보존 범위를 벗어난 커서는 `reset: true`로 알린다. 구독 리소스는 `spoke://mail/changes`다.
- MCP 서버는 로컬 SDK 1.29.0을 우선 사용한다. 없으면 같은 작업 트리의 OpenClaude SDK를 사용한다. 앱이 만든 0600 소켓과 인증 파일을 사용하며 엔진이 없으면 한 번 실행하고 최대 20초 기다린다. 응답이 끊겨도 변경이나 발송을 재시도하지 않는다.
- 공통 10개와 메일 업무 17개에 전용 계정 연결 도구 `account_import`를 추가했다. 이 도구는 일회용 식별자를 받아 기존 비공개 파일 인계를 마치며 오너 승인이 필요하다. 발송은 `owner-each`이며 작성 창이 한 번만 명령을 수령한다. `destructiveHint`는 휴지통 이동에만 적용한다. 결과에는 민감 표시를 적용한다.
- IMAP 서버의 읽음·깃발과 삭제를 반영할 때 UID 중복을 제외한 전체 응답 수가 메일상자 수와 일치하는지 확인한다. 폴더 사이의 이동은 이전 UID가 사라지고 Message-ID가 유일하게 일치할 때 원래 ID와 본문 캐시를 유지한다. 이 조건이 성립하지 않으면 수신과 삭제로 나뉠 수 있다.
- 기존 AI 패널 전환과 연락처·캘린더의 별도 엔진 및 저장소 분리는 아키텍처 문서의 B·C 단계에 남아 있다. 허브, 하네스 및 작업자 A2의 등록 파일은 수정하지 않았다.

## 변경 파일

`agent/plugins/mail/`을 기준으로 묶었다. 중괄호 안에 각 파일 이름을 표시했다.

| 영역 | 파일 |
|---|---|
| 플러그인 | `.claude-plugin/plugin.json`, `.mcp.json`, `.gitignore`, `README.md`, `skills/mail/SKILL.md`, `design/a1-report.md` |
| MCP | `mcp/{server.mjs,server.test.mjs,client.mjs,import.mjs}` |
| 연결 및 미리보기 | `connect.py`, `test/test_connect.py`, `preview/tauri.mjs` |
| 통합 검사 | `test-integration/{account.py,test_account.py,greenmail.py,spoke.mjs,profile.md,README.md}` |
| 공통 매뉴얼 | `../../defaults/manuals/mail/SKILL.md` |

아래는 `.local/velo/` 기준이다.

| 영역 | 파일 |
|---|---|
| 네이티브 앱 | `src-tauri/capabilities/default.json`, `src-tauri/src/{lib.rs,windows.rs,spoke.rs,qwen.rs,greenmail.rs}`, `src-tauri/src/imap/{client.rs,idle.rs,types.rs}` |
| 창 및 진입점 | `src/{main.tsx,App.tsx,Mailbox.tsx,QwenMail.tsx,QwenMail.test.tsx}` |
| 저장소 및 본문 | `src/services/db/{connection.ts,messages.ts,migrations.ts}`, `src/services/mailbox.ts` |
| Gmail | `src/services/gmail/{sync.ts,sync.test.ts,syncManager.ts,syncManager.test.ts}` |
| IMAP 및 큐 | `src/services/imap/{imapSync.ts,imapSync.test.ts,tauriCommands.ts}`, `src/services/queue/{queueProcessor.ts,queueProcessor.test.ts}` |
| 엔진 및 피드 | `src/suite/mail/spoke/{engine.ts,engine.test.ts,feed.ts,changes.sql,page.sql,messages.ts,compose.ts,imap.ts}` |
| 창, 감시 및 동작 | `src/suite/mail/{MailWindow.tsx,actionStore.ts,actions.ts,actions.test.ts,attachmentData.ts,inboxWatch.ts,inboxWatch.test.ts,syncFlow.test.ts}` |
| 작성 및 창 연결 | `src/suite/mail/compose/{ComposeView.tsx,ComposeWindow.tsx,model.ts,useCompose.ts,integration.test.tsx}`, `src/suite/mail/events/{links.ts,integration.test.tsx}` |
| 제거한 수집 코드 | `src/suite/mail/mailHarvest.ts` |

## 자동 검증

| 위치 | 명령 | 결과 |
|---|---|---|
| 플러그인 루트 | `node --test mcp/server.test.mjs` | 3 통과, 1 건너뜀. 메모리 전송으로 28개 도구와 구독을 검사하고 별도 stdio 프로세스에서 목록을 확인했다. |
| 플러그인 루트 | `python3 -IB test/test_connect.py` | 11 통과 |
| 플러그인 루트 | `python3 -I -B -m unittest discover -s test-integration -b` | 14 통과 |
| 플러그인 루트 | `node --check test-integration/spoke.mjs` | 통과 |
| `.local/velo` | `npx --no-install tsc --noEmit -p .` | 오류 0 |
| `.local/velo` | 아래 Vitest 명령 | 63개 파일, 736 통과. 첫 병렬 실행에서 워커 시간 초과가 발생해 동시 실행 수를 5로 제한했다. |
| `.local/velo` | Vite `build({build:{write:false}})` | 엔진 청크 포함 출력 75개를 메모리에서 확인했다. |
| `.local/velo/src-tauri` | `cargo check --offline` | 통과 |
| `.local/velo/src-tauri` | `cargo test --offline -- --nocapture` | 러너 집계 53 통과, 0 실패, 6 ignored. 통과 집계 중 1개는 소켓 바인드 거부로 SKIP을 출력하고 종료했다. |
| `.local/velo/src-tauri` | `cargo test --offline --lib greenmail::memory_header_sync_300 -- --ignored --nocapture` | 위 ignored 중 1개 별도 통과. 로컬 Java 파이프로 300통, 첨부 75개, 받은 편지함 플래그 240건을 확인했다. |

```sh
npm_config_offline=true npm test -- src/suite/mail src/main.test.tsx src/QwenMail.test.tsx src/MailConnect.test.tsx src/MailCompose.test.tsx src/services/db src/services/gmail/sync src/services/queue src/services/imap src/services/email src/services/mailImport.test.ts src/suite/settings --maxWorkers=5
```

## 남은 검수

1. 샌드박스가 소켓 바인드를 `EPERM`으로 거부했다. 허용된 환경에서 Node 가짜 소켓 테스트와 Rust `socket_permissions_and_peer`를 다시 실행해 토큰 인증, 0600 권한, 피어 UID와 알림을 확인한다.
2. [격리 테스트 프로필과 GreenMail 절차](../test-integration/README.md#헤드리스-mcp와-idle)에 따라 빈 테스트 프로필과 테스트 번들에서 `headless_mcp_sync_and_idle`을 실행한다. 헤드리스 수신 300건 뒤 임대 중 SMTP 1통에 대해 10초 내 알림과 301번째 수신을 검증한다. 메모리 DB 및 파이프 테스트만 이 환경에서 실행했다.
3. 허브 스케줄을 끈 테스트 환경에서 `--engine`과 `--hidden` 실행 시 메일 창과 시작 화면이 보이지 않는지 확인한다. 메일 창 열기와 다시 열기만으로 수신이 시작되지 않아야 한다. 모든 창을 닫은 후에도 `spoke_health`가 응답해야 한다.
4. 창의 확인 버튼과 ⌘⇧N으로 진행률과 새 메일 표시를 확인한다. 작성 창에서 제목·주소·첨부를 바꾸고 5초 뒤 피드를 확인한다. 폐기와 발송을 구분하고 오너가 승인한 테스트 발송이 중복되지 않는지 확인한다.

공통 규칙에 따라 앱 번들 빌드, 화면 촬영, 실제 프로필·키체인 접근 및 `velo.patch` 재생성은 수행하지 않았다.
