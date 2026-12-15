# Qwen 요청 하나가 최종 응답이 되기까지

이 Mac에서 Qwen4-35B-A3B Q4_K_M은 토큰을 예측하는 모델이고, Splash 1.8.1은 모델 가중치를 읽고 Metal에서 추론하는 엔진이다. 프로젝트 파일을 읽고 권한을 확인하고 다음 차례를 시작하는 주체는 Node.js CLI다. 실행 중인 서버는 `127.0.0.1:40401`의 Qwen4 하나에 동시 요청 두 개를 받는다.

[![코드 파일명과 영역별 글자색을 표시한 Qwen 전체 흐름도](model-context-current.svg)](model-context-current.svg)

**파랑**은 메인 CLI와 도구 실행, **주황**은 컨텍스트 압축, **초록**은 Splash 내부, **보라**는 하위 에이전트의 병렬 분기·합류다. **빨강**은 사용량이 기본 447,000토큰에 닿아 다음 추론이 요약을 기다리는 지점이다. 각 상자의 첫 줄은 해당 단계의 코드 파일명이다.

| 따라볼 경로 | 그림 | 편집용 원본 |
|---|---|---|
| CLI 입력 → 모델 요청 → 도구 또는 최종 답변 | [전체 흐름 SVG](model-context-current.svg) | [Mermaid](model-context-current.mmd) |
| HTTP 요청 하나 → 입력 처리 → 후보 토큰 생성·검증 → 스트림 | [Splash 내부 SVG](qwen-splash-inference.svg) | [Mermaid](qwen-splash-inference.mmd) |
| 루트 작업 계획 → 중첩 위임과 현황 배포 → 검증 작업 합류 | [실제 위임 시퀀스 SVG](qwen-agent-parallel.svg) | [Mermaid](qwen-agent-parallel.mmd) |
| 주 작업 진행 중 요약 → 이후 원문 결합 | [병렬 압축 SVG](model-context-proposed.svg) | [Mermaid](model-context-proposed.mmd) |

## 코드에서 따라가는 순서

| 순서 | 실행 지점 | 데이터와 결정 |
|---|---|---|
| 1 | [REPL.tsx](../../agent/openclaude/src/screens/REPL.tsx) · `onSubmit → onQuery → onQueryImpl` | 입력을 사용자 메시지로 만들고 해당 세션의 이력과 취소 신호를 넘긴다. SDK 출력 모드에서는 [QueryEngine.ts](../../agent/openclaude/src/QueryEngine.ts)가 같은 쿼리 루프를 호출한다. |
| 2 | [query.ts](../../agent/openclaude/src/query.ts) · `query → queryLoop` | 마지막 압축 경계부터 이력을 모으고, `nextAction`과 `taskInstructions`로 필수 단계·허용 도구를 정한다. `coordinationCall` 또는 `initialReadBatch`가 완성된 호출을 제공하면 CLI에서 바로 도구 실행으로 넘어간다. 그 밖의 행동은 모델이 생성한다. |
| 3 | [autoCompact.ts](../../agent/openclaude/src/services/compact/autoCompact.ts) · `autoCompactIfNeeded` | 다음 요청 전에 해당 스레드의 입력 예산을 확인한다. 요약이 준비되면 `PrefixJobs.poll → compactConversation → buildPostCompactMessages`가 요약과 보존한 원문을 새 활성 문맥에 반영한다. |
| 4 | [claude.ts](../../agent/openclaude/src/services/api/claude.ts) · `queryModelWithStreaming` → [openaiShim.ts](../../agent/openclaude/src/services/api/openaiShim.ts) · `OpenAIShimMessages.create` | 앱 내부 메시지·도구 형식을 OpenAI 호환 형식으로 변환한다. `localModelRequest`가 사고·출력 예산을 적용하고 로컬 Splash에 HTTP POST를 보낸다. |
| 5 | [server.py](/opt/homebrew/Cellar/splash/1.8.1/libexec/server/server.py) · `FrontendHandler.do_POST → _serve` → [openai.py](/opt/homebrew/Cellar/splash/1.8.1/libexec/server/dialects/openai.py) · `post_chat` | [Frontend.prepare](/opt/homebrew/Cellar/splash/1.8.1/libexec/server/frontend.py)가 대화·도구를 템플릿에 넣고 토큰화한다. [NativeBackend.submit](/opt/homebrew/Cellar/splash/1.8.1/libexec/server/backend.py)과 [MultiplexedRuntime.submit](/opt/homebrew/Cellar/splash/1.8.1/libexec/server/runtime.py)이 요청 ID를 붙인 이진 프레임을 네이티브 엔진으로 넘긴다. |
| 6 | `NativeRuntime::handle → Engine::submit`, `Engine::tick → Scheduler::next → model_.submit` | 스케줄러가 실행 가능한 요청을 고르고 입력을 처리하는 prefill 또는 다음 토큰을 생성하는 decode 배치를 구성한다. 각 요청은 자체 생성 상태를 가지며 두 요청이 같은 GPU 배치에 들어갈 수 있다. [Engine.cpp](https://github.com/incoai/splash/blob/2589261feaeb32d6b50e64ae95ca90ea1c9f4e4d/runtime/engine/Engine.cpp#L465) · [Scheduler.cpp](https://github.com/incoai/splash/blob/2589261feaeb32d6b50e64ae95ca90ea1c9f4e4d/runtime/engine/Scheduler.cpp#L372) |
| 7 | `Qwen4ExpTarget::addPrefill`, `DFlashDraft::addLayers / addHead`, `encodeVerifyCommit` | prefill에서 입력 토큰의 모델 상태를 만든다. 생성 중 DFlash2가 후보를 제안하고 대상 Qwen4의 연산과 샘플링 정책이 채택할 토큰을 확정한다. 확정한 상태를 다음 스텝에서 사용한다. [Qwen4ExpTarget.cpp](https://github.com/incoai/splash/blob/2589261feaeb32d6b50e64ae95ca90ea1c9f4e4d/runtime/model/Qwen4ExpTarget.cpp#L126) · [초안과 검증 Runtime.cpp](https://github.com/incoai/splash/blob/2589261feaeb32d6b50e64ae95ca90ea1c9f4e4d/runtime/model/Runtime.cpp#L2918) |
| 8 | `Engine::apply → events_.tokens` → `_dispatch_message` → `openai.stream` → `openaiStreamToAnthropic` | 요청 ID별로 생성 결과가 돌아온다. 서버가 SSE로 텍스트 또는 도구 이름·인자 조각을 보내고 CLI 어댑터가 내부 이벤트로 조립한다. 생성 종료 시 종료 사유와 요청한 사용량도 전달한다. [SSE 반환 구현](/opt/homebrew/Cellar/splash/1.8.1/libexec/server/dialects/openai.py) |
| 9 | [StreamingToolExecutor.addTool](../../agent/openclaude/src/services/tools/StreamingToolExecutor.ts) 또는 [runTools](../../agent/openclaude/src/services/tools/toolOrchestration.ts) → [runToolUse](../../agent/openclaude/src/services/tools/toolExecution.ts) → `tool.call` | 입력 스키마와 훅·권한을 검사한다. 동시 실행 가능한 도구를 함께 시작하고, 순차 실행이 필요한 호출을 기다린다. 결과는 해당 `tool_use_id`로 이력에 들어가 다음 모델 요청의 입력이 된다. |
| 10 | [AgentTool.call](../../agent/openclaude/src/tools/AgentTool/AgentTool.tsx) → [runAgent](../../agent/openclaude/src/tools/AgentTool/runAgent.ts) → `query` | 기본 CLI에서는 PlanWorkTool.call → ThreadPlan.run이 작업별 지시·허용 도구와 agentId를 연결한다. 부모와 자식은 같은 루트 작업표에 상태를 전달한다. 재귀 위임 결과는 직속 부모가 수신한다. |
| 11 | `queryLoop → onQueryEvent` | 생성되는 텍스트가 화면에 표시된다. 후속 도구·훅 작업이 끝나면 턴을 종료하고 세션 이력을 기록한다. |

## 메인과 작업자 사이에 오가는 데이터

메인의 모델 호출은 오너 원문, 최근 대화의 짧은 맥락, 승인된 결정과 인계 결과를 사용한다. 작업마다 독립된 메시지 이력과 agentId가 있다. 관련성은 메인이 만든 계획의 직속 부모·자식, 선후행 관계, 공통 주제로 결정한다. 작업자가 모델을 다시 호출할 때 전체 건수와 관련 피어의 가장 최근 상태를 최대 8건 전달한다. 모든 이벤트에 별도의 모델 요청을 보내지는 않는다. [메인 입력 구성](../../agent/openclaude/src/local/coordinatorContext.ts) · [작업표와 이벤트 배포](../../agent/openclaude/src/local/threadPlan.ts)

작업자는 재위임 시 보유 슬롯을 반납하고 자식 인계를 기다린다. 스케줄러는 선행 작업이 성공한 즉시 대기열에 후속 작업을 추가한다. 실패한 선행 작업이 있으면 후속 작업을 차단하고, 메인은 실패 범위에 교정 기회를 한 번 가진다. 부모가 받은 결과마다 인계 여부를 표시한다. 이 표시는 부모의 작업표에 결과가 도착한 시점을 뜻한다. [위임 도구](../../agent/openclaude/src/local/PlanWorkTool.ts) · [상태 표시](../../agent/openclaude/src/components/CodingStatus.tsx)

## 중첩 위임 실행 검증

2026-12-13 설치된 `qwen -p`와 로컬 Splash에서 별도 작업 폴더의 세 파일로 확인했다. `pair`는 `alpha`와 `beta`를 자식으로 두고 두 결과를 모았고, 메인 직속 `gamma`는 세 번째 파일을 읽었다. 최종 빌드의 세션 이벤트 20번에서 gamma, 26번에서 pair의 부모 인계가 기록됐다. 세 읽기 워커는 각각 Read를 한 번씩 실행했고, verify는 도구를 호출하지 않았다. verify 워커는 28번에서 시작했고 30번에서 결과를 돌려줬다. 다섯 작업 모두 완료·인계 상태였고 CLI는 한 줄로 `amber-719`, `cedar-243`, `lilac-625`를 출력했다.

오너가 하위 작업 수를 지정하면 계획의 `childCount`로 검사한다. 상위 계획에서 자식 작업 명세까지 미리 정의한 경우 `childIds`로 소유자를 지정해 해당 부모 아래에서 한 번만 실행한다. `after`는 실행 순서와 결과 인계에 사용한다. 작업별 `tools`는 직접 사용할 수 있는 도구를 좁힌다. 검증 워커를 메시지 종합에만 쓸 때는 빈 배열을 지정할 수 있다.

## 변경 전 비교 측정

2026-12-13에 임시 프로젝트에서 설치된 CLI와 실제 Splash를 사용했다. 아래 시간은 한국 시간이다.

- **두 하위 에이전트.** 17:17:34.188에 메인의 동일 모델 응답에서 서로 다른 ID의 `Agent` 호출 두 개가 나왔다. A는 `east.txt`를 읽어 17:17:36.338에 `OAK-314`를 반환했다. B는 `west.txt`를 읽어 17:17:38.654에 `MAPLE-592`를 반환했다. 두 워커의 실행 시간이 겹쳤고 메인은 17:17:39.162에 두 값을 출력했다.
- **중복 작업.** 같은 실행에서 17:17:19.498에 CLI의 고정 위임이 먼저 발생했다. 이 선행 워커는 두 파일을 직접 읽고 반환했다. 이후 메인이 요청대로 두 워커를 다시 띄워 같은 파일을 재확인했다. 약 10.3초가 선행 위임에 쓰였다. 이 실행의 추가 지연은 최종 병렬 구간 전에 발생했다.
- **병렬 압축(32,768토큰 설정 실험).** 임계점을 재현하기 위해 최근 사용량을 넣은 테스트 이력으로 시작했다. CLI 추정값 22,276에서 앞부분 13개 메시지의 요약을 시작했고, 주 작업의 파일 읽기가 이어지는 동안 실제 서버에서 `active_lanes=2`를 관측했다. 다음 호출에서 최근·신규 메시지 14개를 보존해 요약을 반영했다. CLI를 종료하고 도구 없이 세션을 재개해도 이전 지시의 식별자와 파일에서 읽은 식별자를 모두 반환했다. 별도 테스트에서 약 95% 대기 경로도 확인했다.
- **네이티브 소스 기준.** Python은 Homebrew에 설치된 파일, C++ 및 Metal 호출 경로는 이 설치본의 `release.json`에 기록된 커밋 `2589261`의 소스를 추적했다. GPU 배치별 함수는 소스 분석이며, 실행에서 측정한 값은 서버 슬롯·세션 도구 이벤트·시각·최종 응답이다.
