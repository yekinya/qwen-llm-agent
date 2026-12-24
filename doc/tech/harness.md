# 로컬 에이전트 하네스

[세부 계획과 품질 검증](wiki-library.md)에서 단계의 선행 조건과 실무 절 선택, 검사 근거의 범위를 설명한다.

`qwen`은 로컬 모델에 작업을 맡기는 CLI 에이전트다. 모델 호출, 도구 실행, 결과 관찰, 수정과 종료를 관리하는 부분을 **에이전트 하네스**라고 부른다. 세션은 시작할 때 모델을 선택하고 각 요청에서 모델 ID를 전달한다. 도구와 작업 절차는 이와 별도로 선택한다.

## 모델 바꾸기

### 관리 모델 설정

[config/models.json](../../config/models.json)의 `default`는 기본 ID인 `qwen4`다. 실행 중에는 `qwen model <ID>`로 전환한다. 진행 중인 요청이 있으면 거부하며 실패 시 이전 설정을 복원한다. `qwen engine llama`와 `qwen engine splash`는 Qwen4 엔진을 바꾼다. 세션별 저장 파일은 `model-options.<ID>.json`이고 Qwen4는 기존 `model-options.json`을 유지한다.

`qwen model status`로 연결 수와 종류, 모델별 상태·동시 처리 수·모드·대기열을 조회한다. [모델 프로토콜](model-protocol.md)의 `gen.start`는 ID와 `aliases`를 사용한다. 게이트웨이가 `effort`를 해당 모델의 전송 필드로 변환하고 사용자 입력 상한이 있으면 해당 엔진의 토큰 수 계산 API를 호출한다. 아래 표에서 `모드`는 `memory.solo` 또는 `memory.coresident`다.

| JSON 키 | llama.cpp | Splash |
|---|---|---|
| `connector.engine`과 선택 항목 `engines` | `llama`로 llama-server 실행 | `splash`로 splash serve 실행. 목록을 생략하면 현재 엔진만 허용 |
| `connector.socket` | `--host /개인경로/이름.sock` | `--host unix:/개인경로/이름.sock` |
| `모드.maxMemory` | 미사용 | 공존 모드에서 `--max-memory 30G` |
| `connector.alias` | `--alias`와 API의 model 값 | `--served-model-name`과 API의 model 값 |
| `files.model` | `--model`에 GGUF 또는 첫 조각 지정 | `--model-dir`에 같은 경로, `--model local/<이름>`에 확장자와 샤드 접미사를 뺀 파일명 지정 |
| `files.mmproj`, `files.draft` | `--mmproj` | `--mmproj`, `--draft-model` |
| `모드.context` (4096~16777216) | `--ctx-size` | `--max-context` |
| `모드.parallel` (1~32) | `--parallel` | `--max-concurrent-requests`. `QWEN4_SPLASH_CONCURRENCY` 우선 |
| `모드.kvUnified` | true면 `--kv-unified`, false면 `--no-kv-unified` | 미사용 |
| `모드.flashAttention` | `-fa`에 on, off, auto 중 하나 | 미사용 |
| `모드.batch`, `모드.ubatch` | `-b`, `-ub` (각 1~65536, ubatch ≤ batch) | 미사용 |
| `모드.cacheType.k`, `.v` | `-ctk`, `-ctv`에 f16, bf16, q8_0, q4_0, q4_1, q5_0, q5_1, iq4_nl 중 하나 | 미사용 |
| `모드.speculative.type` | `--spec-type`에 ngram-mod, ngram-map-k, ngram-cache, ngram-simple 중 하나. none이면 추측 인자 생략 | 미사용 |
| `모드.speculative.ngramMatch`, `.ngramMin`, `.ngramMax` | `--spec-ngram-mod-n-match` (1~64), `--spec-ngram-mod-n-min`, `--spec-ngram-mod-n-max` | 미사용 |
| `모드.sleepIdleSeconds` (0~86400) | `--sleep-idle-seconds` | `--idle-release` |
| `reasoning.server` | `--reasoning-effort`. off는 `--reasoning off --chat-template-kwargs '{"reasoning_effort":"off"}'` | `--default-reasoning-effort`. off는 none으로 변환 |
| 고정 인자 | `--offline --ui-config-file runtime/qwen-ui.json` | `--offline` |
| `모드.args` | 문자열 배열을 그대로 추가 | 동일 |

`files`의 경로는 모두 `models/` 기준이다. 절대 경로와 `..`는 허용하지 않는다. `files.mmproj`, `모드.parallel`, `reasoning.transport`는 한 값 또는 허용 엔진별 객체를 받는다. Qwen4의 `parallel`은 `{"splash": 2, "llama": 1}`이며 프로젝터는 각각 BF16과 Q8_0이다. `모드.args`에는 `--host`, `--port`, `--model`, `-m`, `--alias`, `--model-dir`, `--served-model-name`과 각각의 `=값` 형식을 쓸 수 없다. 엔진 인자는 다음 기동에서 다시 읽는다.

### 세션 사고 강도와 동시 요청

| `reasoning` 키 | 동작 |
|---|---|
| `levels` | 비어 있지 않은 고유 문자열 목록. `/effort`는 이 목록과 서버에 강도를 맡기는 `server`를 허용한다. |
| `default`, `preset` | 메인 시작 강도와 예산 프리셋. 프리셋은 fast, balanced(기본), deep 중 하나다. Glimmer는 medium과 balanced, Qwen4는 xhigh와 deep으로 시작한다. 유효한 프로젝트 저장값이 우선하며 지원이 끝난 사고 값은 알림 후 시작값으로 복원한다. |
| `off`, `background` | `/fast`는 off에 지정된 강도를 쓴다. 요약·압축·보조 호출은 background를 쓴다. background가 null 또는 off이면 끄기를 요청한다. off가 null이면 실제로 끄고, Glimmer에서는 low로 낮춘다. |
| `transport` | template-effort는 `chat_template_kwargs.reasoning_effort`로 전달한다. enable-thinking은 같은 객체에 `enable_thinking`도 넣고 본문의 `reasoning_format`을 deepseek 또는 none으로 정한다. openai-effort는 본문의 `reasoning_effort`를 쓰고 끔은 none으로 보낸다. |

게이트웨이는 동시 처리 수를 설정값 이내로 유지한다. llama.cpp의 슬롯 수나 Splash의 메모리 계획에서 확인한 한도가 작으면 낮춰서 운영한다. CLI는 `model.props`를 조회하고 동시 처리 수가 2 이상이면 병렬 요약을 허용한다.

### 새 모델 추가

1. 가까운 구성 하나를 `models` 안에 복사한다. 새 ID는 영문자나 숫자로 시작하고 영문자, 숫자, 점, 밑줄, 더하기와 하이픈으로 최대 160자까지 쓴다. `status`는 명령용으로 남겨 둔다. 복사한 항목에서 `legacyOptions`를 뺀다.
2. `label`, 커넥터와 가중치 경로를 바꾸고 지원하는 엔진, 서버 옵션, 사고 수준과 전송 방식을 지정한다. 엔진별 객체의 키는 `engines` 목록과 맞춘다.
3. 루트에서 `python3 -IB agent/model/model_config.py serve-args <ID> | tr '\0' '\n'`으로 기동 없이 검증한다. 첫 줄은 엔진, 이후는 실행 인자다. 임시 파일을 쓸 때는 두 로더 모두 `QWEN4_MODELS_FILE`로 파일 경로를 지정한다.
4. `qwen model <ID>`로 전환한다. 아직 서버를 실행하지 않을 때는 `default`를 편집해 다음 기동에 사용할 수 있다.

### Glimmer 기본값의 측정 근거

검수자가 M5 Pro 64GB와 llama.cpp b13171에서 Muse-Glimmer-1.5-30B Q6_K로 측정했다. 28B dense, 52층, KV 헤드 2개, 슬라이딩 윈도우 2048 구성이다.

| 적용한 값 | 관찰 결과 |
|---|---|
| Flash Attention auto | 이 환경에서는 켜진다. 끄면 입력 처리에 14배의 시간이 걸렸다. |
| batch 2048, ubatch 512 | ubatch 1024와 2048보다 빨랐다. |
| K·V 모두 f16 | q8_0에서는 생성 속도가 7% 낮아졌다. |
| ngram-mod, match 8 | 일반 생성 속도를 유지하면서 부분 수정 출력은 2.7배, 반복 출력은 8배 빨라졌다. |
| parallel 4, 통합 KV, 컨텍스트 500,000 | 네 요청이 컨텍스트를 공유했다. 총 처리량은 3.3배, 요청당 속도 감소는 14%, 메모리 사용량은 29GB였다. |
| 메인 medium, 보조와 서버 low | low에서 어려운 코드 추론을 틀렸고 high는 비용이 3배였다. 템플릿은 low, medium, high, xhigh를 지원하며 끌 수 없다. |

### 세션별 선택

`qwen --runtime 파일.json`은 `{"model":"glimmer"}`처럼 등록된 ID나 별칭 하나만 받는다. 예전 HTTP 주소와 직접 지정한 슬롯 수는 거부한다. CLI, 하위 작업, 요약, 한국어 검수와 보호된 웹 읽기 후 요약이 프로세스별 연결을 공유한다. 모델마다 컨텍스트가 다르고 공존 중에는 한도가 줄어든다. 긴 대화는 전환 전에 요약한다.

## 작업계획과 배정

1. 메인이 요청을 보호 처리하고 세션의 목표와 이전 결과를 복원한다. 인증·승인과 장애 처리는 실행 전후에 계속 적용한다.
2. [위키](knowledge.md)에서 명시한 분야와 현재 단계의 절차를 확보한다. FTS5와 임베딩으로 관련 자료를 추리고 절차 본문은 최대 네 개만 넣는다. 유사도만으로 추천한 항목은 참고용이다. 작업 폴더 메모는 권한과 작업 순서를 변경하지 못한다.
3. [공통 절차](../../agent/defaults/wiki/INDEX.md)의 `needs`는 함께 선택됐을 때 필요한 선행 절차 ID, `evidence`는 인계할 검증 근거, `channel`은 선택적인 도구 탐색 힌트다. 본문 순위에서 밀린 명시적 분야도 선후관계와 완료 기준은 남긴다.
4. 단일 결과는 직접 처리한다. 별도 산출물로 위임할 때 `PlanWork`가 `lane` 또는 작업 ID·제목으로 절차를 연결한다. 계획에 없는 워커를 추가하지 않는다. 선행 작업이 성공한 뒤 필요한 인계만 이어받는다.
5. `inspect`로 배정된 워커는 기존 허용 도구 가운데 Read·Glob·Grep·LSP만 쓴다. 현재 작업이 성공적으로 읽은 파일 최대 32개의 경로와 선언명 일부를 메모리에 두고 관련 후보 최대 6개를 참고 자료로 보낸다. 전체 저장소를 순회하지 않는다.
6. 같은 출력 경로를 `writes`에 선언한 작업과 실제 데스크탑 조작은 순서를 정한다. 명시한 선후관계, 테스트 우선 단계, 중첩 계획과 재시도 범위를 보존한다. 미신고 경로·별칭까지 차단하는 파일 잠금 기능은 없으므로 파일 소유 범위를 분명히 정한다.
7. 실패하면 그 결과를 기다리는 작업만 보류한다. 독립 작업은 진행하고 메인이 실패한 범위만 기존 재시도 예산 안에서 교정한다. 실행과 검증 결과를 구분해 오너에게 보고한다.

```sh
qwen knowledge plans '코드 분석, 웹사이트 디자인과 문서 작성, 구현 후 브라우저에서 검증하고 MCP 워크플로 자동화'
```

이 예에서 글쓰기·MCP 확인·디자인·코드 조사는 함께 시작할 수 있다. 구현은 코드 조사와 디자인에 의존한다. 브라우저 관찰은 구현 뒤, 자동화는 MCP 확인과 화면 관찰 뒤, 최종 검수는 필요한 결과를 모은 뒤 시작한다. `+`는 병행 후보이고 화살표는 단계 순서다. 실제 배정은 각 작업의 선행 조건과 가용 슬롯에 따른다. 위 명령은 계획 조회만 수행한다.

## 다른 도구와 함께 쓰기

| 참고한 구현 | 강점과 적용 범위 |
|---|---|
| [Cline](https://docs.cline.bot/core-workflows/plan-and-act) | 탐색과 변경을 구분한다. 읽기 전용 조사 역할을 적용했다. [체크포인트](https://docs.cline.bot/core-workflows/checkpoints) 복제는 제외했다. |
| [Roo Code](https://roocodeinc.github.io/Roo-Code/features/boomerang-tasks/) · [OpenCode](https://opencode.ai/docs/agents/) | 독립된 담당 범위와 짧은 인계, 역할별 도구 제한을 기존 스케줄러와 연결했다. [Roo 저장소](https://github.com/RooCodeInc/Roo-Code)는 보관 상태다. |
| [Aider](https://aider.chat/docs/repomap.html) | 관련 심볼 선별과 [편집 후 검사](https://aider.chat/docs/usage/lint-test.html)를 참고했다. 읽은 범위의 작은 목록과 기존 검사 결과를 활용한다. |
| [Continue](https://docs.continue.dev/customize/deep-dives/rules) | 상황별 규칙을 적용한다. 담당 절차와 현재 단계에 따라 위키를 선택한다. |
| [Open WebUI](https://docs.openwebui.com/features/tools/mcp/) · [n8n](https://docs.n8n.io/flow-logic/subworkflows/) | 도구 선택과 재사용할 하위 흐름을 참고했다. 현재 연결된 MCP 도구 이름, 내장 화면 관찰, 기존 일정 기능을 선택적으로 안내한다. |
| [Hermes Agent](https://hermes-agent.nousresearch.com/docs/) | 메시지 게이트웨이와 지속 기억, [예약 실행](https://hermes-agent.nousresearch.com/docs/user-guide/features/cron/), [작업 위임](https://hermes-agent.nousresearch.com/docs/user-guide/features/delegation/)을 함께 다룬다. 기존 [메신저 연동](architecture.md#hermes의-기술-구성과-qwen-메신저-세션)을 유지한다. |

서비스 기능은 [MCP](https://modelcontextprotocol.io/docs/learn/architecture)나 프로젝트 플러그인으로 연결한다. 다른 에이전트 전체를 실행하려면 상대가 제공하는 CLI 또는 [ACP](https://opencode.ai/docs/acp/)에 맞는 어댑터가 추가로 필요하다. 이번 구현은 외부 하네스를 실행하거나 설치하지 않는다. 메인이 승인과 변경 범위를 관리하고 외부 워커에는 최소 입력, 전용 작업 폴더와 제한 시간만 주는 구성이 적합하다. 세션 전체나 인증 저장소를 넘기지 않는다.
