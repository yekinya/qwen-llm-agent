# 채팅과 CLI 에이전트 아키텍처

CLI와 허브가 [모델 게이트웨이](model-protocol.md)에 연결한다. 게이트웨이는 요청을 모델별로 배정하고 엔진의 전용 유닉스 소켓에서 HTTP와 SSE를 사용한다.

## CLI 기반 구성

```text
폴더 선택 → qwen-local-cli.sh → 세션 기록 프로세스 → macOS 샌드박스 → OpenClaude
                                          ├─ model.sock → 게이트웨이 → Splash 또는 llama.cpp → 선택한 모델
                                          │          ← 답변 또는 도구 호출
                                          └─ 권한 확인 → 파일·셸 도구 → 결과를 다음 모델 요청에 포함
```

프로젝트 폴더에서 `qwen`을 실행하면 해당 위치를 작업 폴더로 사용하고 서버를 자동 기동하거나 재사용한다. `run.sh serve`는 미리 게이트웨이를 시작한다. `run.sh chat`은 도구를 끈 CLI 세션을 연다. [도구 실행 과정](../cli-agent.md)

## 구동 사양

다음 값은 이 Mac에서 확인한 환경과 실행기 기본값이다. 디스크 용량과 실행 중 메모리는 서로 다른 수치다.

| 항목 | 확인한 값 |
|---|---|
| 호스트 | macOS 26.6, arm64, Apple M5 Pro, 통합 메모리 64GiB, Metal 가속 |
| 모델 | Muse Glimmer 1.5 30B GGUF `Q6_K` 22.87GB. 기본 모델 Qwen4-35B-A3B GGUF `Q4_K_M` 3조각 합계 32.90GB. |
| 이미지 입력 | 현재 Glimmer는 텍스트 전용. Qwen4에서 Splash는 BF16 프로젝터 0.90GB, llama.cpp는 Q8_0 프로젝터 0.61GB를 사용한다. |
| 서버 | llama.cpp `b13171`로 Glimmer 실행. Qwen4는 Splash 1.8.1과 DFlash2 또는 llama.cpp를 사용한다. |
| 추론 | 컨텍스트 설정 500,000토큰. 일반 출력 한도 81,920, 요약 출력 상한은 실제 세션 한도의 10%. Glimmer 기본 사고 강도는 `medium`, Qwen4는 `deep / xhigh`. 단독 모드에서 Glimmer는 4개, Qwen4는 Splash 2개 또는 llama.cpp 1개다. |
| 유휴 시 동작 | 요청 없이 300초가 지나면 서버가 모델을 내린다. 프로세스는 연결을 받고 다음 추론 요청에서 모델을 다시 읽는다. |
| CLI 추가 구성 | OpenClaude 0.1.6, macOS Seatbelt, Node.js 26.10.0(실행), Bun 1.3.11(빌드), ripgrep 16.0.0(검색). 설치된 실행 번들은 `agent/openclaude/dist/cli.mjs`. |

## CLI 확장과 상태

작업 폴더 선택 → 선택적 버전 생성 → 버전 샌드박스 진입 → 프로필·스킬·플러그인·MCP 등록 → 채팅 입력 훅 → 슬래시 명령 또는 모델 → 도구 훅과 권한 판정 → 실행 결과 순으로 동작한다. 스킬·훅·도구 승인·공용 세션은 CLI가 소유한다. [실행 경로와 상태 파일](../cli-agent.md) · [프로필과 MCP 구성 예](guide-dev.md)

오너 입력을 받은 메인은 `PlanWork`에 업무, 담당 계층, 우선순위와 선행 조건을 등록한다. 스케줄러가 실행 가능한 작업을 골라 독립 컨텍스트에서 실행한다. 자식에게 재위임한 부모는 대기하는 동안 슬롯을 돌려준다. 작업 상태는 모든 계층에서 루트로 올라가고, 루트는 선후행 관계와 주제가 일치하는 워커에 짧은 현황을 배포한다. 모든 자손이 직속 부모에게 인계된 후 메인이 결과를 보고한다. [코드 수준 전체 흐름](../diagnostics/model-context-current.svg) · [스레드 통신 순서](../diagnostics/qwen-agent-parallel.svg)

메인과 위임 에이전트는 같은 Node.js CLI의 작업 문맥으로 실행한다. 실행기는 macOS의 `sandbox-exec`로 파일 쓰기·삭제를 선택한 작업 폴더에 한정한다. 셸과 자식 프로세스는 전역 명령·라이브러리를 읽고 외부에 접속할 수 있다. 별도 터미널에서 `qwen -w 이름`을 실행하면 독립된 버전과 세션이 생긴다. 상태판은 프로젝트의 `.agent/threads/`에서 실시간 작업 요약을 읽어 각 세션의 메인과 하위 에이전트를 연속된 행에 표시한다. Splash의 두 슬롯은 메인·하위 에이전트·배경 요약이 공유한다. 한 CLI가 동시에 생성하는 배경 요약은 최대 1개다. [작업 상태와 권한](../cli-agent.md) · [워크트리 실행법](guide-dev.md)

CLI에서 메인은 위임·선택·검증을 조율하고 하위 에이전트는 같은 파일 경계 안에서 작업한다. 작업 완료 시 세션 기록 프로세스가 요약 이력을 갱신하고 재사용 가능한 사실을 프로젝트 공용 Markdown으로 게시한다. 각 워크트리는 키워드별 요약과 이전 평가에서 얻은 짧은 계획만 읽는다. 이 과정은 로컬 파일 처리로 끝난다. [지식 자산과 작업 평가](../cli-agent.md#지식-자산과-작업-평가)

## Hermes의 기술 구성과 Qwen 메신저 세션

2026-12-12에 확인한 Hermes Agent의 구성은 다음과 같다.

| 계층 | Hermes에서 맡는 역할 |
|---|---|
| 에이전트 런타임 | Python 3.11–3.14에서 CLI와 메신저가 같은 `AIAgent`를 호출한다. 대화 루프가 모델을 호출하고 도구 실행 결과를 다음 턴에 반영한다. |
| 모델 연결 | 공통 리졸버가 공급자와 모델 이름을 받아 API 형식, 연결 주소, 인증 정보를 결정한다. CLI·게이트웨이·예약 작업에서 이 로직을 공유한다. |
| 도구와 실행 환경 | 도구 레지스트리, MCP 클라이언트, 스킬·플러그인을 사용한다. 터미널 실행 환경으로 로컬·Docker·SSH 등을 선택할 수 있다. |
| 세션과 저장소 | SQLite에 대화와 세션 계보를 저장하고 FTS5로 검색한다. |
| 메신저 | 플랫폼 어댑터가 수신 이벤트를 공통 메시지로 변환한다. 게이트웨이가 발신자 권한과 세션을 찾고 답장을 보낸다. Slack에는 Bolt와 Slack SDK, Telegram에는 python-telegram-bot을 사용한다. DM 페어링은 터미널에서 승인한다. |

조사 기준은 Hermes의 커밋 `38375f1`이다. [공식 아키텍처](https://github.com/NousResearch/hermes-agent/blob/38375f1ca9e7d1da190ea41fcf51387b5f926e9d/apps/docs/content/en/developer-guide/architecture.md) · [패키지 의존성](https://github.com/NousResearch/hermes-agent/blob/38375f1ca9e7d1da190ea41fcf51387b5f926e9d/pyproject.toml) · [DM 페어링 구현](https://github.com/NousResearch/hermes-agent/blob/38375f1ca9e7d1da190ea41fcf51387b5f926e9d/gateway/pairing.py)

Qwen은 Hermes의 어댑터와 로컬 승인 구조를 기존 Node.js 런타임에 구현했다. 메신저 작업도 현재 대화의 컨텍스트, 모델, 훅과 도구 권한을 사용한다. 메시지 전달에 별도의 모델 호출은 없다.

```mermaid
flowchart LR
    S["Slack DM"] <-->|"Socket Mode 수신 · Web API 답장"| G["로컬 메신저 게이트웨이"]
    T["Telegram 개인 대화"] <-->|"봇별 수신기 1개"| C["공용 코어 · telegram-core.mjs"]
    K["Mac 키체인 · 봇 ID별 토큰"] --> C
    C --> R["telegram-room.mjs · 승인된 프로젝트별 판정"]
    R -->|대상 확정| G
    R -->|동점| T
    G <-->|"127.0.0.1 임시 포트 · 세션 인증"| Q["Qwen CLI 메인 스레드"]
    U["터미널 소유자"] -->|구독 승인 및 도구 승인| Q
    Q <-->|추론| M["모델 게이트웨이 · model.sock"]
    Q <-->|기존 파일 및 명령 권한| W["선택된 작업 폴더"]
```

**Telegram 공용 코어**는 같은 Mac 사용자의 Qwen 창들이 공유한다. `agent/messenger/gateway.mjs`가 각 터미널의 인증된 로컬 요청을 받고 `telegram-client.mjs`를 통해 사용자 전용 Unix 소켓에 연결한다. `cli.py`가 코어의 기동 잠금과 봇별 수신 잠금을 관리한다. 첫 연결에서 코어를 시작하고 마지막 클라이언트가 사라진 뒤 약 5초 후 종료한다. 한 봇의 마지막 프로젝트가 닫히면 그 봇의 폴링을 멈춘다. Slack 연결은 기존대로 각 창에서 처리한다.

- **공용 저장소** — `~/Library/Application Support/QwenLocal/telegram/catalog.json`에 봇 ID, 사용자명, 프로젝트 실제 경로의 SHA-256 해시별 선택과 키워드를 저장한다. 원문 토큰은 Mac 키체인 `QwenLocal.Messenger`의 `TELEGRAM_BOT_TOKEN.<봇 ID>`에 둔다. 같은 봇 ID는 갱신하며 새 ID는 추가한다. 예전 키체인 항목은 첫 목록 조회 때 검증 후 가져오고 삭제하지 않는다.
- **세션 인증** — 개인 대화의 일회용 코드를 현재 프로젝트에서 승인한다. DM 발신자와 채팅방, 봇, 프로젝트, 세션이 일치해야 작업을 받는다. 봇 선택은 재시작 후 복원하지만 인증 권한과 작업 큐는 메모리에만 둔다.
- **수신과 실행** — `TelegramRoom.receive`가 업데이트를 중복 제거하고 승인된 각 `TelegramProject.evaluate`에 전달한다. 프로젝트 지정, 폴더명, 키워드 순으로 비교한다. 최고 점수가 동점이면 휴대폰 선택을 기다린다. 대상이 확정된 프로젝트의 큐만 사용하므로 무관한 모델 호출과 작업 이력을 만들지 않는다. 질문과 결과는 원래 작업의 세션과 DM으로만 보낸다. 터미널 입력이 같은 작업에 섞이면 DM에는 터미널 확인 안내만 보낸다.

[등록과 프로젝트 선택 방법](guide-dev.md#qwen을-켠-상태에서-telegram-연결하기) · [공용 코어 회귀 검사](../../agent/tests/core/telegram-core.test.mjs)

### 설치 후보 탐색과 실행

CLI는 요청한 대상 이름과 종류를 받아 활성 카탈로그 어댑터를 병렬 조회한다. 마켓 어댑터는 Codex·Claude 형식의 배포 목록에서 개별 플러그인의 원본과 경로를 찾고, 스킬 어댑터는 GitHub 저장소의 `SKILL.md`를 찾는다. Homebrew와 npm 어댑터는 패키지 메타데이터를 사용하며, npx 후보에는 실행 파일이 선언되어 있어야 한다. Git 어댑터는 공개 저장소와 커밋을 찾는다.

검색기는 동일 원본·형식·버전의 중복을 합치고 이름 일치와 배포 목록에서 확인한 저장소를 우선한다. 플러그인은 고정된 커밋의 매니페스트까지 대조한다. 검색 결과에는 설치 방식과 대상을 최대 5개 표시한다. 설치 요청은 사용자 지정 범위 안에서 npm, git, brew, 기타 순으로 평가해 실행 가능한 npm 또는 git 후보의 고정 ID를 설치기로 넘긴다. 사용자가 직접 선택한 ID도 같은 권한 검사를 거친다. 세션 호스트는 지정된 공개 카탈로그로 요청을 전달하고 Git·npm과 파일 쓰기는 작업 폴더의 샌드박스에서 수행한다. Mac 전체에 적용되는 Homebrew 설치는 일반 터미널에서 별도로 승인한다. [명령과 프로젝트 설정](guide-dev.md#작업-폴더에-도구-설치하기)
