# M2 모델 게이트웨이 검수 기록

2026-12-21 · R1 정리 후 트리 · macOS arm64

기본 모델을 Qwen4로 정했다. 세션과 허브에서 모델로 가는 TCP 경로를 제거했다. [QW 1 프로토콜과 업무코드 13개](../../doc/tech/model-protocol.md), [코드 원본](../model/gateway/codes.json), [양쪽 구현이 검증하는 바이트 벡터](../tests/fixtures/model-protocol.json)를 함께 관리한다. 이번 작업에서는 실제 서비스에 요청하거나 엔진을 실행하지 않았다. 기존에 떠 있는 TCP 서비스의 종료와 실제 엔진의 소켓 바인딩은 별도 검수 대상이다.

## 이번 작업에서 쓴 파일

프로젝트 루트 기준이다. 작업 전부터 있던 R1 이동과 그 밖의 로컬 변경은 제외했다.

| 구분 | 파일 |
|---|---|
| 신설 · 게이트웨이 | `agent/model/gateway/{codes.json,protocol.mjs,client.mjs,server.mjs,scheduler.mjs,engines.mjs,paths.mjs}`, `agent/model/gateway_client.py` |
| 신설 · 샌드박스 | `agent/sandbox/model.sb` |
| 신설 · 검증 | `agent/tests/fixtures/{model-protocol.json,model-pairs.py,model-session.mjs}`, `agent/tests/model/{gateway.test.mjs,test_gateway.py}` |
| 신설 · 문서 | `doc/tech/model-protocol.md`, `agent/design/m2-report.md` |
| 설정과 기동 | `config/{models.json,README.md}`, `run.sh`, `agent/model/{model-config.mjs,model_config.py,model-runtime.mjs,model-options.mjs,ensure-server.py}` |
| 세션과 권한 | `agent/bin/{qwen-local-cli.sh,runtime-profile.mjs}`, `agent/core/launch.mjs`, `agent/session/session-host.py`, `agent/native/src/lib.rs`, `agent/sandbox/workspace.sb` |
| 허브와 브라우저 | `agent/hub/{jobs.mjs,scripts/assistant-probe.mjs}`, `agent/visual/{client,flow,inspect,site}.mjs` |
| OpenClaude 기반 소스 | `agent/openclaude/src/services/api/{openaiShim.ts,openaiShim.test.ts,providerConfig.ts}`, `agent/openclaude/src/{components/StartupScreen.ts,utils/status.tsx,utils/providerProfile.ts,entrypoints/cli.tsx}`, `agent/overlay/openclaude.changes.json` |
| 프로젝트 추가 소스 | `agent/openclaude/src/components/CodingStatus.tsx`, `agent/openclaude/src/local/{taskContext,koreanReview,privacy,incidentEvidence}.mjs` |
| 기존 검증 | `agent/tests/fixtures/model-config.json`, `agent/tests/model/{model-config.test.mjs,model-options.test.mjs,runtime-profile.test.mjs,test_engine_switch.py,test_model_config.py}`, `agent/tests/browser/{browser,quality}.test.mjs`, `agent/tests/hub/{hub,hub-proxy}.test.mjs`, `agent/tests/privacy/{korean-review,privacy}.test.mjs` |
| 기존 문서 | `README.md`, `BUILD.md`, `agent.md`(AGENTS.md 링크 대상), `agent/README.md`, `doc/tech/{architecture,guide-dev,harness,hub-architecture,incident-recovery}.md` |
| 재빌드 산출물 | `agent/bin/{agent-native.node,agent-hook}`, `agent/openclaude/dist/{cli.mjs,cli.mjs.map}` |

## 접속자 전환

| 접속자 | 이전 | 현재 |
|---|---|---|
| OpenClaude 메인·하위 작업 | fetch로 채팅 POST | 프로세스 공유 Client에서 gen.start, rid별 gen.delta와 gen.end를 OpenAI SSE Response로 복원. 모델 ID·별칭과 역할 전달 |
| 작업 라우팅·한국어 검수·개인정보 요약 | 비스트리밍 HTTP | 같은 연결에 helper 역할. 스트림을 합쳐 JSON Response 반환 |
| 장애 진단·환영 화면·상태·공급자 검사 | URL과 HTTP 조회 | model.status와 model.sock 표시, 로컬 공급자 분기 |
| 허브 jobs와 assistant-probe | 엔진 status 및 slots 조회 | hub 인증 연결에서 model.status 조회. 허브가 띄운 작업용 CLI는 등록된 세션이며 role은 hub |
| 실행기·모델 옵션 | OPENAI_BASE_URL, 모델 목록·props·토큰 계산 HTTP | model.props로 실행값 확인. 서버가 대상별 사고 필드와 토큰 계산 API 선택 |
| 엔진 | 루프백 HTTP 리스너 | 전용 소켓과 HTTP/SSE. Splash는 unix:경로, llama는 절대 .sock 경로 |
| visual | 모델 포트 제외 | 포트 예외 삭제. 로컬 개발 페이지, 사설 주소와 외부 사이트 검사는 유지 |
| 사용자 명령 | 임의 로컬 주소로 --runtime, llama-cli 직접 연결 | --runtime 파일에 등록 ID 또는 별칭만 허용. run.sh chat은 내장 도구를 끈 CLI 사용 |

## PID 검증과 Seatbelt 변경

실행기가 실제 자식에서 자기 PID만 등록하고 exec로 이어 간다. 세션은 설치별 전송 키로 인증한다. 관리자·허브·상태 클라이언트는 샌드박스에서 읽을 수 없는 별도 키로 종류와 커널 PID를 포함한 추가 증명을 보낸다. UID, PID, 시작 시각을 확인해 PID 재사용을 차단한다.

- 임시 AF_UNIX socketpair 테스트에서 최종 세션 PID 61223은 성공했고 Bash를 경유한 자식 PID 61224는 같은 토큰을 읽었지만 거부됐다. 서버가 받은 커널 PID와 실제 자식 PID도 일치했다. 두 소켓 끝의 PID를 임의로 주입하지 않았다.
- 별도 프로세스의 Node 서버에 Python이 관리자 연결로 등록하고 exec로 Node로 교체한 뒤 동일 PID로 model.status 인증을 통과했다. 실제 sandbox-exec를 거치는 전체 경로는 이 환경에서 확인하지 못했다.
- `workspace.sb`에 model 디렉터리와 gateway 하위 읽기, hub 디렉터리와 paths.mjs 읽기를 추가했다. 새 소스 의존성은 model-runtime → gateway/client → protocol·codes.json·paths → hub/paths다. OpenClaude의 어댑터·검사와 agentContext는 번들에 포함한다. 파일 이동은 없다.
- 새 `model.sb`는 qwen-local-cli.sh에서 모든 CLI 모드의 넓은 허용 규칙 뒤에 붙인다. MODEL_DIR과 MODEL_KEYS로 필요한 메타데이터, model.sock과 model.token 읽기 및 유닉스 연결을 허용한다. 키와 소켓 변경, model.admin 읽기, svc 하위 엔진 파일 접근과 연결을 금지한다. 기존 모델 TCP 허용 인자는 삭제했다.
- macOS libsandbox의 sandbox_compile_string으로 임시 경로를 넣은 최소 규칙, workspace, workspace와 tool-access 조합, full-access에 각각 model.sb를 붙여 문법 검사를 통과했다. 프로필을 실제 프로세스에 적용한 결과는 실환경에서 확인해야 한다.
- Python 등록은 샌드박스 진입 전이다. `model_config.py`는 독립 실행 시 -I에서도 인접 gateway_client.py를 찾도록 경로를 지정한다. 등록·관리 클라이언트는 설치된 OpenSSL libcrypto의 EVP를 사용한다.
- hub.sock은 정상 앱·MCP 프록시·훅이 자식으로 연결하는 기존 구조라서 세션 전용 PID 검사를 적용하지 않았다. 도구의 허브 직접 접근 차단은 남은 작업이다. [감독자별 권한 등록과 전용 채널 설계](../../doc/tech/model-protocol.md#허브-소켓의-별도-전환)를 기록했다.

## 검증 결과

| 검증 | 시작 기준 | 변경 후 |
|---|---|---|
| Node 파일별 동일 조건 비교 | 386개 중 통과 320, 실패 61, 건너뜀 5 | 391개 중 통과 324, 실패 60, 건너뜀 7 |
| Python 전체 | 46개 중 통과 43, 오류 3 | 48개 중 통과 45, 오류 3 |
| 문서 플러그인 npm test | 133개 중 통과 95, 실패 36, 건너뜀 2 | 동일 |
| 모델 전용 Node | 기존 HTTP 테스트 포함 | 23개 중 통과 21, 건너뜀 2 |
| 모델 전용 Python | 기존 관리 테스트 포함 | 11개 통과 |
| Bun OpenClaude shim·providerProfile | 별도 비교 없음 | 23개 통과 |
| Rust 오프라인 빌드와 Bun 번들 | 별도 비교 없음 | 모두 성공 |

같은 제한으로 비교한 파일에서 새 실패는 0개다. Node 실패가 하나 줄어든 것은 TCP 프로필 통합 테스트를 새 가짜 게이트웨이 통합 테스트로 교체하고 이 환경에서 해당 테스트가 건너뛰어졌기 때문이다. 기존 실패가 해결됐다는 뜻은 아니다.

원래 Node 전체 명령은 browser-flow.test.mjs의 루프백 listen EPERM 후 대기해 중단했다. 일부 기존 테스트가 실제 CLI로 모델을 부르므로 임시 HOME·QWEN_HUB_HOME과 자식 명령 차단을 적용해 비교했다. 제한을 둔 전체 실행은 기준 390개(통과 321, 실패 61, 취소 3, 건너뜀 5), 중간 실행 398개(통과 328, 실패 61, 취소 4, 건너뜀 5)였다. 브라우저 파일이 진행한 범위가 달라 이 숫자로 회귀를 판정하지 않았다. 최종 비교는 두 번 모두 파일별 12초, 동시 파일 2개로 실행하고 양쪽에서 시간 초과한 browser-flow.test.mjs를 집계에서 제외했다. 파일 소켓 bind도 EPERM으로 실패했다. 임시 리스너 테스트에 대한 권한 확대 요청은 자동 승인 검토에서 거절됐다. 응답은 approval request failed이며 추가 사유는 제공되지 않았다. 임시 스트림 쌍 테스트는 실제 커널 자격 증명, HTTP 파서와 SSE, 암호화와 취소를 사용한다.

동일 RID의 seq 순서, 세 RID 동시 처리와 슬롯 상한, 기존 기본 모델 요청이 끝날 때까지 새 요청 대기, 단독 → 기본 공존 → 추가 공존 → 추가 해제 → 단독, 공존 실패 → 기본 정지 → 요청 모델 단독 → 기본 복귀를 확인했다. 중간 단절·취소·무응답 시간 초과·버퍼 재생·엔진 종료 후 재기동·키 교체를 검증했다. 재연결은 남은 조각과 종료 기록만 복구한다. 공존으로 컨텍스트가 줄어도 이미 열린 CLI의 시작 시 한도가 자동 갱신되지는 않는다. sleeping은 유휴 시간에 따른 추정이며 기동 진행률은 시작과 완료를 표시한다.

### 오버레이

수정한 기반 파일 7개 모두 기존 매니페스트의 원본 줄 좌표를 보존해 편집을 합성하고 restore 결과와 SHA-256을 대조했다. 별도 원본 체크아웃을 여는 전체 check는 하지 않았다. 기존 매니페스트와 현재 소스 사이의 다음 7개 불일치는 이번 변경과 무관해 유지했다. 경로는 agent/openclaude/src 기준이다.

- `components/permissions/AskUserQuestionPermissionRequest/{AskUserQuestionPermissionRequest,QuestionView}.tsx`
- `components/permissions/BashPermissionRequest/BashPermissionRequest.tsx`
- `query.ts`, `services/tools/toolExecution.ts`
- `tools/AskUserQuestionTool/AskUserQuestionTool.tsx`, `utils/permissions/permissions.ts`

## 남은 HTTP와 검색 결과

- 모델용 TCP 연결 및 수신 경로는 실행 소스에서 찾지 못했다. 엔진 HTTP는 gateway/engines.mjs의 socketPath 전용이다. 가짜 엔진의 HTTP도 유닉스 스트림이다.
- 40401 검색에서 이전 기록인 `agent/design/m1-docs.patch`, `agent/plugins/mail/design/mac-suite.md`, `doc/analysis/qwen4-harness-analysis.html`, `doc/diagnostics/{model-context-current.mmd,model-context-current.svg,qwen-splash-agent.md}`, `doc/tech/hub-architecture.md`의 위반 감사표가 남았다. 메일 `velo.patch`의 CSP는 검수자 담당으로 유지했다. 모델과 127.0.0.1 주소가 함께 나오는 항목도 과거 진단·메일 자료다.
- OPENAI_BASE_URL은 OpenClaude 일반 공급자·Gemini·Azure·Ollama 분기와 관련 테스트, 독립 provider-launch.ts·system-check.ts, OpenClaude 안내와 오버레이, 로컬에서 미설정임을 확인하는 테스트에 남았다. 관리 세션에는 주소를 설정하지 않고 HTTP 분기보다 먼저 게이트웨이로 보낸다.
- 루프백 HTTP가 필요한 기능은 Google OAuth 콜백, visual의 로컬 페이지·로그인 보조, life의 임시 표시 페이지, catalog/bridge.py의 세션별 호스트 중계, 메신저 제어와 사용자가 지정한 MCP 서버다. 개발용 로컬 페이지 수신 규칙도 유지했다. 마운트된 모델 파일과 외부 서비스는 검수에 사용하지 않았다.

## 검수자 실행 순서

아래 명령은 실제 Mac에서 검수자가 실행한다. 첫 블록은 가짜 모델만 사용한다. 파일 바인딩과 Seatbelt가 허용된 환경에서 건너뜀이 없는지 확인한다.

```sh
cd "$REPO"  # 이 저장소의 루트
CARGO_NET_OFFLINE=true agent/native/build.sh
(cd agent/openclaude && ../bin/bun run scripts/build.ts)
(cd agent && PATH=/opt/homebrew/bin:$PATH node --test tests/model/*.test.mjs)
(cd agent && python3 -IB -m unittest discover -s tests/model -p 'test_*.py')
```

이전 TCP 서비스는 오너가 종료하고 다른 작업이 없는 때에만 다음 검수를 수행한다. 첫 터미널에서 qwen을 유지하며 두 번째 터미널에서 조회한다. lsof의 TCP 조회 결과는 비어야 한다. 개인 폴더와 소켓의 소유자·권한, 실제 PID, 슬롯과 모드를 확인한다.

```sh
qwen
# 두 번째 터미널
cd "$REPO"  # 이 저장소의 루트
qwen model status
ps -axo pid,ppid,comm | grep -E 'node|sandbox-exec|python|splash|llama'
lsof -nP -iTCP:40401 -sTCP:LISTEN
lsof -nP -U | grep -E 'model[.]sock|/svc/.*[.]sock'
ls -ld "$(node agent/bin/runtime-profile.mjs)" "$(node agent/bin/runtime-profile.mjs)/model.sock"
```

아래는 세션별 Glimmer 선택과 공존 검수다. 같은 설치의 다른 작업에 영향을 줄 수 있으므로 별도 검수 시간에 수행한다. 300초 뒤 추가 모델 해제와 기본 모델 단독 복귀를 확인한다.

```sh
review=$(mktemp -d)
printf '%s\n' '{"model":"glimmer"}' > "$review/profile.json"
(cd "$review" && qwen --runtime profile.json --tools '' -p '한글로 한 단어만 답해 주세요.')
qwen model status
sleep 310
qwen model status
```

모든 작업이 끝난 후에만 `qwen model muse-glimmer`, `qwen model qwen4`, `qwen model rotate-key`, `qwen model status`를 차례로 검수한다. 기본값은 Qwen4로 돌려 둔다. 키 교체는 모든 연결을 끊는다. 이전 세션에서 재인증을 확인한다. 게이트웨이를 종료하려면 `./run.sh stop`을 사용한다.
