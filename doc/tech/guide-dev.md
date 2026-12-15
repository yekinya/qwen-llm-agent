# 개발 및 실행 가이드

이 Mac의 실행기는 `~/llm/qwen4/run.sh`다. 서버는 설치 경로에서 모델을 찾고, 에이전트는 시작할 때 선택한 디렉터리를 작업 대상으로 사용한다.

## 추론 엔진 선택

Mac 터미널에서 어느 폴더에서든 `qwen engine`으로 저장된 기본값과 실제 실행 엔진을 확인한다. `qwen engine llama`는 llama.cpp로, `qwen engine splash`는 Splash로 전환한다. 각 명령은 진행 중인 추론 요청을 확인하고, 기존 서버를 종료한 뒤 같은 포트에서 새 서버가 준비되면 선택을 `runtime/engine`에 저장한다. 이미 실행 중이던 CLI는 작업을 마친 뒤 `/exit`로 닫고 같은 프로젝트에서 `qwen --continue`로 열면 새 엔진의 사고 강도·토큰 설정을 적용한다. 새 CLI에서는 `/옵션`으로 엔진과 한도를 확인한다.

동시 추론 기본값은 Splash 2개다. 슬롯 수는 Mac 터미널에서 `curl -fsS http://127.0.0.1:40401/status | python3 -c 'import json,sys; print(json.load(sys.stdin)["memory_plan"]["budget"]["concurrent_requests"])'`로 확인한다. 단일 슬롯으로 운영할 때는 진행 중인 요청을 마치고 `~/llm/qwen4/run.sh stop` 후 `QWEN4_SPLASH_CONCURRENCY=1 ~/llm/qwen4/run.sh serve`로 기동한다. CLI는 시작할 때 실제 슬롯 수를 읽는다. [병렬 압축 동작](../cli-agent.md#자동-압축과-동시-추론)

Splash 1.8.1은 Homebrew의 `incoai/tap/splash`를 사용한다. 두 엔진이 같은 Qwen4 GGUF 세 조각을 읽고, Splash는 DFlash2 초안 모델과 BF16 비전 프로젝터를 추가로 읽는다. [모델 파일과 출처](../../README.md) · [Splash API](https://github.com/incoai/splash/blob/main/docs/api.md)

## 채팅만 실행

```sh
~/llm/qwen4/run.sh serve
```

서버가 준비되면 [브라우저 채팅 열기](http://127.0.0.1:40401/)를 선택한다. 서버가 이미 실행 중이면 주소만 연다. 같은 서버에 터미널 채팅 클라이언트로 접속할 수 있다. 모델 선택 화면이 뜨면 `qwen4`의 번호를 입력한다.

```sh
~/llm/qwen4/runtime/llama-cli --server-base http://127.0.0.1:40401 --reasoning off
```

## CLI 에이전트만 실행

모델을 실행하기 전에도 `qwen manual git` 또는 `qwen manual --os linux 잠자기 방지`로 [공통 매뉴얼](common-manuals.md)을 미리 볼 수 있다. 대화 중에는 `/manual`과 `/result`를 사용한다.

프로젝트 폴더로 이동해 `qwen`을 실행하면 ASCII 문자로 그린 여우와 입력창이 열린다. 현재 폴더가 샌드박스의 작업 경로가 된다. 실행기는 40401의 로컬 서버를 재사용하며 필요한 경우 서버를 기동한다.

```sh
cd /경로/내프로젝트
qwen
```

실행기는 맥 터미널의 `PATH`를 가져와 Homebrew, npm 전역 명령과 사용자 설치 도구를 찾는다. 셸 별칭은 실행 파일과 별도로 관리된다. 실행 중인 세션에서 경로 변경을 적용하려면 `/exit` 후 같은 폴더의 터미널에서 `qwen --continue`를 실행한다.

| 진단 결과 | 의미 |
|---|---|
| `command -v codex`가 경로를 출력함 | 현재 셸에서 실행 파일을 찾았다. `codex --version`으로 실행도 확인한다. |
| `EPERM` 또는 `EACCES` | 표시된 경로의 읽기·실행 또는 쓰기 권한을 확인한다. 사용자 홈에 쓰는 프로그램은 프로젝트 안의 출력·캐시 경로가 필요할 수 있다. |
| `npm --version` 성공 후 `npm view`에서 `ENOTFOUND` | npm 실행은 성공했다. 레지스트리 주소와 DNS를 확인한다. |

자동화에서는 폴더를 명시한다. 아래 예제에서는 검색과 읽기 도구만 모델에 제공한다.

```sh
~/llm/qwen4/agent/bin/qwen-local-cli.sh --workspace "$PWD" \
  --tools 'Glob,Grep,Read' -p '이 프로젝트의 진입점 파일을 찾아 역할을 알려줘.'
```

웹 화면이 필요 없는 경우에는 첫 번째 터미널에서 `~/llm/qwen4/run.sh serve --no-ui`를 시작한 뒤 두 번째 터미널에서 CLI를 연다. 기존 명령 `~/llm/qwen4/run.sh agent`는 현재 폴더를 바로 선택한다. 대화 기록과 프로필은 작업 폴더의 `.agent/cli/`에 쓴다. 도구용 홈은 맥 사용자 홈이고 npm 캐시는 `.agent-local/.npm/`, Git 등 자식 프로세스의 `TMPDIR`은 `.agent-local/tmp/`다. 빌드 스크립트는 `AGENT_BUILD_DIR`로 `.agent-local/build/`를 사용할 수 있다. 프로젝트가 직접 지정한 출력 폴더와 Git 저장소 메타데이터는 각 도구의 설정을 따른다. [폴더 접근 규칙](../cli-agent.md)

에이전트는 `/exit`로, 기본 서버는 `~/llm/qwen4/run.sh stop`으로 종료한다. 다른 포트에 띄운 서버는 그 터미널에서 `Ctrl+C`를 사용한다.

## 상태 확인과 문제 진단

| 확인할 내용 | 명령 | 기대 결과 |
|---|---|---|
| 서버 상태 | `curl -fsS http://127.0.0.1:40401/health` | `{"status":"ok"}` |
| 모델 이름 | `curl -fsS http://127.0.0.1:40401/v1/models` | 목록에 `qwen4` |
| 실제 구동값 | `qwen engine`과 `GET /v1/models` | Splash에서 `qwen4` 항목의 `owned_by`는 `splash`, 기본 `max_model_len`은 `500000`. llama.cpp는 `GET /props`의 `default_generation_settings.n_ctx`로 확인 |
| 포트 점유 | `lsof -nP -iTCP:40401 -sTCP:LISTEN` | 의도한 서버가 `127.0.0.1:40401`을 수신 중 |

API 전용 서버에서 웹 루트 `/`의 404는 정상이다. 상태는 `/health`로 확인한다. 에이전트가 시작할 때 연결에 실패하면 40401의 서버와 모델 별칭부터 확인한다. 서버 한도는 사용을 마친 뒤 `serve --ctx-size 500000`처럼 지정하고 에이전트도 재시작한다. API 전용 구성이라면 이때 `--no-ui`도 함께 지정한다.

macOS 폴더 경계, 훅 차단, 스킬·플러그인 등록, 버전 재사용은 `node --test ~/llm/qwen4/agent/tests/*.test.mjs`로 확인할 수 있다. 이 테스트는 임시 폴더 안에서 읽기·쓰기를 수행하고 이웃 폴더를 직접 지정하거나 링크를 경유한 쓰기가 거절되는지 검사한다.

## 에이전트 소스를 바꿨을 때

복원 포크의 TypeScript를 수정한 후에는 번들을 다시 빌드한다. 아래 명령은 기존에 설치한 프로젝트 전용 Bun을 사용한다.

```sh
cd ~/llm/qwen4/agent/openclaude
../bin/bun install --frozen-lockfile --ignore-scripts
../bin/bun run scripts/build.ts
../bin/bun test src/services/api/openaiShim.test.ts
node --test ../tests/owner-progress.test.mjs
~/llm/qwen4/run.sh agent --version
```

Rust 소스는 `agent/native/`에 있다. 이 Mac에서는 다음 명령으로 잠금 파일에 고정한 의존성을 빌드하고 macOS용 훅 실행 파일과 Node 애드온을 `agent/bin/`에 설치한다. 시스템에 Cargo가 없으면 프로젝트의 `.agent-local/toolchains/rust/`를 사용한다. 빌드 캐시는 `.agent-local/build/native/`에 쌓인다.

```sh
cd ~/llm/qwen4
./agent/native/build.sh
```

설치된 CLI에는 실행 파일이 포함되어 있다. 작업 폴더에서 `qwen`을 새로 시작하면 새 번들과 훅이 적용된다. `first.md와 second.md를 비교해줘`처럼 파일을 명시하면 메인이 권한을 확인하고, 하위 에이전트가 작은 텍스트 파일을 한 턴에서 읽는다. 각 파일은 개별 `Read` 호출로 이력에 남는다. 모델이 세운 계획에서도 파일 읽기가 서로 독립적이라고 명시하면 같은 경로를 이용한다. 자동 묶음의 상한은 4개 파일, 합계 8 KiB다.

워크트리 이벤트 수집기 `agent/tree-events.c`를 바꾸면 프로젝트 루트에서 macOS 실행 파일도 다시 빌드한다.

```sh
/usr/bin/clang -O2 -Wall -Wno-deprecated-declarations -framework CoreServices -framework CoreFoundation agent/tree-events.c -o agent/bin/tree-events
```

정상 빌드는 `dist/cli.mjs`를 생성하며 이 설치본의 버전 표시는 `0.1.6 (Qwen4 Local CLI)`다. 실행 점검은 위의 읽기 전용 예제로 시작하고, 파일 도구를 바꿨다면 작은 테스트 프로젝트에서 **실패 출력 확인 → 코드 수정 → 같은 테스트 재실행**까지 확인한다. [구동 사양](architecture.md) · [파일 도구의 동작](../cli-agent.md)

## 기본 언어, 프롬프트, 실행 경로

CLI 공통 시스템 프롬프트는 `agent/launch.mjs`에서 구성한다. 여기에 작업 폴더의 `AGENTS.md`와 프로필의 `systemPrompt`를 추가한다. 기본 실행에서 Git 상태와 최근 커밋의 자동 조회는 꺼져 있다. [실행기](../../agent/launch.mjs)

작업 폴더에서 첫 실행 후 `.agent/cli/profile.json`을 편집하고 CLI를 다시 연다. 아래 예시는 프로젝트에 `plugins/editor`와 `mcp__docs__lookup` 도구가 있을 때 사용할 수 있다. `prefix`는 입력 첫머리에, `phrase`는 지정한 문구가 포함된 입력에 일치한다. 더 긴 문구가 우선하며 `args`는 명령에 먼저 전달할 고정 인자다.

```json
{
  "language": "한국어",
  "systemPrompt": "코드를 바꾼 뒤 실행한 테스트와 결과를 알려 주세요.",
  "plugins": ["plugins/editor"],
  "routes": [
    { "phrase": "UI를 다듬어", "command": "unslop" },
    { "prefix": "문서 검색", "tool": "mcp__docs__lookup" },
    { "prefix": "마켓 목록", "command": "plugin", "args": "marketplace list" }
  ]
}
```

프로젝트 슬래시 명령은 `.claude/commands/이름.md`로 추가할 수 있다. 새 플러그인 폴더를 프로필에 등록했다면 재시작한 뒤 `/routes`에서 실제 이름을 확인한다. `-p` 모드에서는 터미널 UI가 필요한 명령이 목록에서 빠진다. [기본 프로필](../../agent/defaults/profile.json) · [훅과 권한](../cli-agent.md)

## MCP 연결과 도구 제공

직접 연결할 서버는 `.agent/cli/mcp.json`에 등록한다. 다음은 프로젝트에 있는 stdio 서버를 Node.js로 시작하는 예다. 프로젝트의 표준 `.mcp.json`과 플러그인이 제공하는 MCP 선언도 OpenClaude의 등록·승인 경로를 사용한다.

```json
{
  "mcpServers": {
    "docs": { "command": "node", "args": ["tools/docs-mcp.mjs"] }
  }
}
```

로컬 HTTP 서버는 `{"type":"http","url":"http://127.0.0.1:9210/mcp"}`와 같이 등록한다. 기본 CLI가 로컬과 외부로 연결할 수 있다. 기존 `--mcp-port` 인자도 허용한다.

Qwen 입력창에서 `context7 을 설치해줘`라고 입력하면 카탈로그에서 공식 npm 패키지 `@upstash/context7-mcp`를 확인하고 프로젝트에 설치한다. 기존 Context7 설정이 있으면 그대로 사용한다. 새로 등록한 경우 다음 Qwen 세션의 `/routes`에서 `mcp__context7__resolve-library-id`와 `mcp__context7__query-docs`를 확인할 수 있다. 두 도구는 세션의 로컬 게이트웨이를 통해 공개 라이브러리 검색과 문서 조회를 수행한다.

다른 MCP 클라이언트에 프로젝트 파일 조회를 제공할 때는 아래 설정을 쓴다. `args`의 경로는 실제 공유할 폴더로 바꾼다. 이 stdio 서버는 모델이 꺼져 있어도 작동하고 `Read`, `Glob`, `Grep`을 제공한다. 폴더 밖 경로와 대화형 승인이 필요한 조회는 거절한다.

```json
{
  "mcpServers": {
    "qwen-project": {
      "command": "/절대경로/qwen-llm-agent/agent/bin/qwen-local-cli.sh",
      "args": ["--workspace", "/절대경로/프로젝트", "mcp", "serve"]
    }
  }
}
```

## 공용 세션과 버전별 작업

```sh
qwen --shared-session review
qwen -w v1
```

같은 폴더에서 같은 공용 이름을 열면 이전 대화를 이어간다. 한 번에 한 터미널이 해당 대화에 쓸 수 있고 `/exit` 후 다른 터미널에서 이어받는다. 여러 터미널에서 동시에 작업할 때는 각자의 세션을 열고 `/shared`로 메모를 주고받을 수 있다.

메인 채팅에서 다음과 같이 요청할 수 있다. 첫 요청은 생성한 작업 ID와 폴더 경로를 돌려준다. 이후 명령에서 예시 ID를 실제 값으로 바꾼다.

```text
이건 워크트리로 작업해줘: 대시보드 표에 정렬을 추가해줘
wt-12ab34cd 워크트리에 키보드 테스트 작업을 추가해줘
wt-12ab34cd 워크트리를 메인에 병합해줘
```

| 동작 | 메인 채팅에서 쓸 명령 |
|---|---|
| 로컬 사본에서 시작 | `/worktree new local --id dashboard 대시보드 표에 정렬을 추가해줘` |
| Git 브랜치에서 시작 | `/worktree new git --id dashboard-git 표 정렬 테스트를 추가해줘` |
| 후속 작업 접수 | `/worktree add dashboard 키보드 조작을 테스트해줘` |
| 작업 ID 조회 | `/worktree list`로 보관된 ID를, `/threads`로 실행 상태와 현재 스레드 ID를 확인한다. |
| 메인 파일에 반영 | `/worktree merge dashboard` 또는 메인 폴더에서 `qwen --merge-tree dashboard` |

채팅으로 만들 때 기본 타입은 `local`이다. 앞선 작업을 “이건 워크트리로 작업해줘”라고 가리키면 최근 사용자 요청과 답변을 전달한다. 셸에서 직접 시작할 때는 `qwen -w dashboard --tree-type local` 또는 `--tree-type git`을 쓴다. 타입을 생략한 셸 명령은 Git 프로젝트에서 Git 타입을 선택한다. 두 타입 모두 생성 당시의 작업 파일과 미커밋·미추적 파일을 포함한다. Git 관리 데이터, 다른 워크트리, 세션 기록 등 실행기 내부 데이터는 복제 대상에서 제외한다. 로컬 작업자는 메인 프로젝트 파일을 읽어 비교할 수 있고 수정은 자기 작업 폴더에서 수행한다.

작업 파일은 `.agent/worktree/<ID>/work/`에 있다. 새 터미널에서 해당 폴더 또는 바로 위의 ID 폴더로 이동해 `qwen`을 실행하면 같은 GNU Screen 화면에 접속한다. 진행 중인 도구 호출과 승인 창도 보인다. `Ctrl+A` 후 `D`를 누르면 화면에서 빠져나오고 작업은 계속된다. `/exit`로 종료한 뒤 다시 열면 같은 이름의 대화를 재개한다. 메인 화면 아래에는 작업 ID와 현재 상태가 표시된다.

병합은 메인에서 요청한다. 생성 시 APFS 복제로 기준본을 보관하고, 병합 시 macOS FSEvents의 이전 위치부터 변경 경로를 조회한다. 이동·삭제된 디렉터리는 해당 하위 경로도 확인한다. 양쪽에서 편집한 텍스트는 `diff3`로 3방향 병합한다. 겹치는 편집이나 양쪽에서 변경한 바이너리가 있으면 충돌 경로를 보여준다. 양쪽의 내용을 확인하고 충돌을 해소한 뒤 같은 명령을 다시 실행한다. 이벤트 이력이 불완전하면 자동 병합을 중단한다. 기준본이 없는 구버전 워크트리도 기존 방식으로 열 수 있다. [Apple FSEvents](https://developer.apple.com/library/archive/documentation/Darwin/Conceptual/FSEvents_ProgGuide/UsingtheFSEventsFramework/UsingtheFSEventsFramework.html) · [diff3의 3방향 병합](https://www.gnu.org/software/diffutils/manual/html_node/diff3-Merging.html)

버전에서 커밋한 작업을 원본으로 가져와 검토하려면 원본 저장소에서 다음 명령을 실행한다. `fetch` 후 `FETCH_HEAD`로 가져온 커밋을 가리킬 수 있다.

```sh
git fetch .agent/worktree/v1/repository.git refs/heads/agent/v1
git diff HEAD...FETCH_HEAD
```

Claude Code의 기본 워크트리는 프로젝트 안 `.claude/worktrees/<이름>/`에 생긴다. Codex 데스크톱의 관리형 워크트리는 기본적으로 `$CODEX_HOME/worktrees` 아래에 만들며, 선택한 브랜치의 HEAD에서 브랜치가 연결되지 않은 상태(detached HEAD)로 시작한다. Codex CLI는 따로 준비한 Git 워크트리 디렉터리에서도 시작할 수 있다. [Claude Code 워크트리](https://code.claude.com/docs/en/worktrees) · [Codex 관리형 워크트리](https://learn.chatgpt.com/docs/environments/git-worktrees) · [Codex CLI](https://learn.chatgpt.com/docs/codex/cli)

## 작업 결과 확인

| 보고 싶은 내용 | 실행할 명령이나 열 위치 |
|---|---|
| 지금 느려진 하위 작업 | 대화 중 `/threads`에서 경과 시간과 ‘병목 점검’ 확인 |
| 방금 끝난 작업의 품질과 다음 실행 계획 | 같은 세션에서 `/evaluation` |
| 여러 버전에서 모은 지식 | `/knowledge 아키텍처` 또는 `/knowledge Android` |
| 세션별 결정과 검증 근거 | `/session-info`로 세션 ID를 확인한 뒤 프로젝트의 `.agent/history.noindex/<세션 ID>/` 열기 |
| 직전 작업의 코딩 지식을 스킬로 인용 | `.agent/knowledge/`에서 해당 Markdown의 출처·검사 결과 확인 |

일반 대화에서는 중요한 설계 결정을 선택지에서 고른다. 목표에 이를 때까지 권장안으로 진행하려면 `/goal 목표`를 입력한다. `/loop 10m 요청`은 현재 CLI가 열려 있는 동안 반복한다. 대화형 터미널에서 진행 동사는 짙은 초록으로 표시한다.

## Qwen을 켠 상태에서 Telegram 연결하기

**Mac 사용자별로 봇 목록을 공유한다.** 프로젝트마다 봇 하나를 선택하며 여러 프로젝트에서 같은 봇을 쓸 수 있다. 업데이트 전에 열어 둔 창은 한 번만 `/exit` 후 다시 실행한다. 이후 봇 등록과 선택은 Qwen을 켜 둔 채 진행한다.

### 첫 프로젝트에서 봇 등록

| 순서 | 입력할 곳 | 할 일 |
|---|---|---|
| 1 | Mac 일반 터미널 | 작업 폴더로 이동해 `qwen`을 실행한다. 예를 들어 `cd ~/workspace/example-site` 다음에 `qwen`을 입력한다. |
| 2 | Qwen 창의 ❯ 입력란 | `/messenger telegram`을 입력한다. 기존 봇이 보이면 ↑↓와 Enter로 선택하고 5단계로 간다. 이전 단일 키체인 봇은 첫 목록 조회 시 확인해 가져온다. |
| 3 | 휴대폰 Telegram의 **@BotFather 채팅방** | 기존 봇은 `/mybots` → 내 봇 → API Token을 연다. 새 봇은 `/newbot`으로 만든다. 토큰을 복사한다. |
| 4 | Mac의 Qwen 창 | 목록에서 **+ 새 봇 등록**을 선택한다. 토큰 전용 입력칸에 붙여넣고 Enter를 누른다. 직접 `/messenger token telegram`을 입력해도 된다. 일반 채팅이나 셸 명령 인자에 토큰을 적지 않는다. |
| 5 | 휴대폰의 **직접 만든 봇과의 개인 채팅방** | Qwen이 안내한 t.me 링크를 연다. 시작 버튼이 있으면 누르고 `subscribe`를 보낸다. 입력란이 보이면 바로 보낼 수 있다. |
| 6 | 같은 Mac Qwen 창 | 봇이 준 `/subscribe telegram 발급코드`를 붙여넣는다. 코드는 5분 이내 한 번만 사용할 수 있다. `/subscribe status`로 봇 이름과 구독 상태를 확인한다. |

### 다른 프로젝트에서 같은 봇 쓰기

1. 첫 프로젝트 창을 켜 둔다. 다른 터미널에서 두 번째 프로젝트로 이동해 `qwen`을 실행한다.
2. Qwen에서 `/messenger telegram`을 입력하고 기존 봇을 선택한다. 이름을 알면 `/messenger telegram @봇사용자명`으로 바로 선택할 수 있다.
3. 휴대폰의 같은 봇에게 다시 `subscribe`를 보낸다. **새 코드**를 두 번째 프로젝트의 Qwen 창에서 승인한다.
4. 휴대폰에서 `/projects`로 두 프로젝트를 확인한다. 새 봇을 등록하면 다른 프로젝트에서도 메뉴를 다시 열 때 목록에 표시된다.

### 휴대폰에서 프로젝트 지정

| 입력 예시 | 동작 |
|---|---|
| `[example-site] 테스트를 실행해줘` | 대괄호 안 이름으로 프로젝트를 지정한다. 같은 이름이 둘이면 `/projects`에 표시된 `[이름#식별자]`를 쓴다. |
| `@qwen4 메신저 동작을 확인해줘` | 문장 앞의 @ 이름으로 지정한다. |
| `example-site의 메뉴를 수정해줘` | 폴더명이 일치하는 프로젝트를 우선한다. |
| `피클의 히어로를 수정해줘` | Qwen 창에서 `/messenger keywords telegram 피클 PICKLE`로 키워드를 등록해 두면 해당 프로젝트가 맡는다. |
| `테스트해줘` | 구독한 프로젝트가 하나면 바로 실행한다. 여러 후보가 있으면 휴대폰에서 번호 버튼을 누른다. 선택은 5분간 유효하며 새 선택 요청이 이전 요청을 대체한다. |
| `[example-site] result 2` | 해당 프로젝트의 긴 답변에서 다음 페이지를 읽는다. |

프로젝트 지정, 폴더명, 키워드 순으로 판정한다. 명시한 프로젝트가 연결되지 않았다면 작업을 실행하지 않는다. 권한이 필요한 셸 명령은 해당 프로젝트의 Mac Qwen 창에서 승인한다.

| 상황 | 조작 |
|---|---|
| 프로젝트 키워드 확인 또는 초기화 | Qwen에서 `/messenger keywords telegram`으로 확인하거나 뒤에 `-`를 붙여 지운다. |
| 수신 연결 다시 열기 | Qwen에서 `/messenger reload telegram`을 실행한다. 같은 토큰이면 기존 구독을 유지한다. 토큰을 교체하면 연결한 각 세션에서 다시 승인한다. |
| 한 프로젝트 구독 해제 | 해당 Qwen 창에서 `/unsubscribe telegram`을 입력하거나 휴대폰에서 `[프로젝트명] unsubscribe`를 보낸다. |
| 현재 DM의 모든 구독 해제 | 휴대폰에서 `unsubscribe`만 보낸다. |
| 프로젝트와 봇의 연결 해제 | Qwen에서 `/messenger disconnect telegram`을 입력한다. 공용 목록과 다른 프로젝트는 유지된다. |
| Qwen 종료 또는 `/clear` | 봇 선택은 기억한다. 작업 수신은 새 세션에서 5~6단계로 다시 승인한다. 같은 폴더를 두 창에서 승인하면 마지막 창이 수신한다. |

[BotFather 공식 안내](https://core.telegram.org/bots/tutorial#obtain-your-bot-token) · [Telegram 수신 API](https://core.telegram.org/bots/api#getupdates)

### Slack과 Mac 셸 명령

Slack 앱에서 Socket Mode를 켜고 `connections:write` 권한의 앱 토큰을 만든다. Bot Token Scopes에 `im:history`와 `chat:write`를 추가하고 봇 이벤트 `message.im`을 구독한다. App Home의 Messages 탭과 메시지 입력을 활성화하고 앱을 워크스페이스에 설치한다. **Mac 일반 셸**에서 `qwen messenger setup slack`으로 앱 토큰과 봇 토큰을 등록한 뒤 **현재 Qwen 창**에서 `/messenger slack`을 입력한다. Slack 봇 DM의 `subscribe`와 Qwen 창의 `/subscribe slack 발급코드`로 승인한다. [Slack Socket Mode](https://docs.slack.dev/apis/events-api/using-socket-mode/) · [Slack 개인 메시지 이벤트](https://docs.slack.dev/reference/events/message.im/)

Mac 일반 셸에서 `qwen messenger list telegram`으로 공용 봇 이름을 확인한다. `qwen messenger setup telegram`, `qwen messenger status`, `qwen messenger`, `qwen messenger --resume 세션UUID`도 사용할 수 있다. Telegram HTTP 409가 계속되면 동일한 봇 토큰을 쓰는 다른 폴링 프로세스나 등록된 웹훅을 확인한다. [Telegram 수신 방식](https://core.telegram.org/bots/api#getting-updates)

### 메신저에서 설치 항목 선택

구독한 DM에서 설치를 요청하면 같은 대화에 선택지가 도착한다. Telegram에서는 번호 버튼을 누른다. 복수 선택은 `+번호` 버튼으로 선택을 바꾸고 `확인` 버튼으로 제출한다. Slack과 Telegram 모두 안내에 표시된 `/선택 코드 1,3`으로 여러 번호를 한 번에 제출할 수 있다. 로컬 원본 경로를 지정하려면 `/입력 코드 상대경로`로 답한다. 코드는 질문마다 새로 발급된다. 프로젝트 선택과 별개로 셸 명령 자체에 승인 규칙이 있으면 DM에 안내가 도착한다. Mac의 Qwen 권한 창에서 실행 범위를 확인한 뒤 승인하거나 거절한다. DM의 최종 결과는 최대 두 페이지이며 다음 페이지는 `result 2`로 읽는다.

### 작업 폴더에 도구 설치하기

**Qwen 채팅창**에서 `context7 플러그인 설치해줘`라고 입력한다. Qwen은 요청한 종류와 출처를 확인하고 사용 가능한 설치 방식을 **npm → git → brew → 기타** 순서로 정한다. npm이나 git으로 설치할 수 있으면 바로 실행한다. 플러그인의 배포 형식은 내부에서 판별한다. 프로젝트에 설정된 명령 권한은 설치에도 적용된다.

| 원하는 작업 | Qwen 창에 입력 |
|---|---|
| 활성화된 검색 출처 확인 | `/catalog sources` |
| Context7 전체 검색 | `/catalog search context7` |
| 플러그인 설치 경로만 검색 | `/catalog search context7 plugin` |
| 특정 배포자의 플러그인 목록 확인 | `/catalog search upstash/context7 plugin` |
| Node 실행 파일이 있는 패키지 찾기 | `/catalog search @upstash/context7-mcp npx` |
| 특정 공개 저장소 확인 | `/catalog search upstash/context7 git` |
| 이름으로 자동 설치 | `/catalog install context7` |
| 지정한 방식으로 설치 | `context7을 git으로 설치해줘` |
| 목록을 보고 직접 선택 | `/catalog-pick context7` |
| 현재 프로젝트의 카탈로그 설치 이력 확인 | `/catalog list` |

**Mac 터미널**에서는 작업할 폴더로 이동한 뒤 같은 인수를 `qwen catalog` 뒤에 붙인다. 예를 들어 `qwen catalog search context7 plugin`은 모델 서버를 시작하지 않고 검색한다. 검색 결과에는 설치 방식과 대상만 최대 5개 표시한다. `qwen catalog install 이름 [방식]`은 Qwen 창과 같은 우선순위를 사용한다. 기존 후보 ID로 설치하는 명령도 지원한다.

| 선택한 항목 | 설치 결과 |
|---|---|
| Codex·Claude 형식의 개별 플러그인 | 마켓 목록과 원본의 플러그인 매니페스트 이름을 대조한다. 지정 커밋의 플러그인을 `.agent/cli/catalog/plugins/`에 설치하고 다음 Qwen 세션에서 등록한다. 플러그인이 요구하는 계정 인증이나 외부 MCP 연결은 해당 서비스의 설정을 따른다. |
| SKILL.md | 선언된 이름을 검사한 뒤 `.agent/cli/config/skills/`에 등록한다. |
| npm 패키지 | 현재 프로젝트에 정확한 버전의 의존성과 잠금 파일을 기록한다. |
| npx 실행 도구 | 같은 npm 레지스트리에서 `bin`이 있는 패키지를 찾아 `.agent/cli/catalog/tools/`에 설치한다. 출력된 경로로 즉시 실행할 수 있고 다음 Qwen 세션에서는 도구 이름도 사용할 수 있다. npm 설치 시 생명주기 스크립트는 비활성화된다. |
| Git 저장소 | `.agent/cli/catalog/repos/`에 얕은 복제본을 만들고 지정 커밋을 체크아웃한다. 빌드가 필요한 저장소의 빌드는 별도 작업이다. |
| Homebrew formula·cask | 해당 Mac 전체에 적용되므로 Qwen 창에 표시된 `qwen catalog brew …` 명령을 **Mac 터미널**에서 실행하고 승인한다. 실행기가 Homebrew의 현재 버전을 다시 확인한다. |

검색은 요청 시 공급자별로 병렬 실행하며 결과를 `.agent-local/catalog.noindex/`에 캐시한다. `npm`과 `npx`는 레지스트리 조회를 공유한다. 프로젝트별 출처를 추가하거나 사용 범위를 줄이려면 **작업 폴더의** `.agent/cli/catalogs.json`에 아래와 같이 지정한다. `marketplaces`와 `skillRepositories`에는 실제 GitHub 공개 저장소 이름을 넣는다. 다음 검색에 바로 반영된다.

```json
{
  "enabled": ["codex", "claude", "skill", "brew", "npm", "npx", "git"],
  "marketplaces": {"codex": [], "claude": []},
  "skillRepositories": []
}
```

같은 저장소의 같은 플러그인이 여러 형식으로 배포되어도 화면에는 Git 설치 경로가 한 번 표시된다. 자동 설치에는 요청한 이름 또는 원본 저장소가 확인된 후보를 사용한다. [Context7의 Codex용 목록](https://github.com/upstash/context7/blob/HEAD/.agents/plugins/marketplace.json) · [Claude용 목록](https://github.com/upstash/context7/blob/HEAD/.claude-plugin/marketplace.json)
