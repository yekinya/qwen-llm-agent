# Qwen4 로컬 코딩 에이전트

이 프로그램에서 코드를 판단하는 모델은 **Qwen4**입니다. Mac에서 직접 빌드한 **OpenClaude**가 작업 디렉터리를 관리하고, Qwen4가 요청한 파일 도구와 테스트 명령을 실행합니다. 서버에는 이미 다운로드한 GGUF를 사용합니다.

## 실행

수정할 프로젝트 폴더에서 다음 명령을 실행합니다. ASCII 여우와 함께 현재 폴더의 입력창이 열립니다. 서버가 꺼져 있으면 실행기가 시작합니다.

```sh
qwen
```

폴더를 인자로 지정하려면 `--workspace "$PWD"`를 사용합니다. 기존 `~/llm/qwen4/run.sh agent` 명령도 같은 샌드박스에서 현재 폴더를 엽니다. [웹 채팅 열기](http://127.0.0.1:40401/)

기본 실행은 프로젝트 쓰기와 로컬 개발 서버를 지원합니다. `/access`로 권한을 조회하고 `qwen manual website`, `qwen manual game`, `qwen manual landscape`로 [창작물 검수 기준과 실행 방법](../doc/tech/visual-quality.md)을 확인할 수 있습니다.

예를 들어 “실패하는 배송비 테스트를 실행하고, 경계값 오류를 수정한 뒤 같은 테스트를 다시 실행해 줘”라고 입력할 수 있습니다. 파일 편집과 명령 실행에는 도구별 승인 규칙을 적용합니다. `/exit`로 터미널 대화를 마칩니다.

파일을 바꾸지 않고 한 번만 질문하는 예제입니다.

```sh
~/llm/qwen4/run.sh agent --tools "Glob,Grep,Read" \
  -p "이 프로젝트의 진입점을 찾고, 어떤 파일부터 읽으면 되는지 설명해 줘."
```

코딩 기능은 `/coding`, 작업별 진행 상황은 `/threads`, 등록된 확장은 `/routes`로 확인합니다. `/knowledge 키워드`는 프로젝트 공용 지식을 찾고, `/evaluation`은 직전 작업의 속도·품질 평가를 보여줍니다. [스킬·훅·권한](../doc/cli-agent.md) · [MCP·공용 세션·워크트리 설정](../doc/tech/guide-dev.md)

## 모델과 프로그램의 역할

| 순서 | 담당 | 실제로 하는 일 |
|---|---|---|
| 1 | 로컬 에이전트 | 현재 작업 경로, 사용자 요청, 대화 기록, 사용 가능한 도구와 입력 형식을 묶습니다. |
| 2 | Splash 또는 llama.cpp와 Qwen4 | `127.0.0.1:40401/v1/chat/completions`에서 추론하고, 예를 들어 `Read`와 읽을 파일 경로를 구조화된 응답으로 돌려줍니다. |
| 3 | 로컬 에이전트 | 도구 입력과 권한을 검사하고 파일을 읽습니다. 결과를 해당 호출 ID에 연결해 모델에 보냅니다. |
| 4 | Qwen4와 로컬 에이전트 | Qwen4가 다음 행동을 고릅니다. `Edit`이면 에이전트가 실제 디스크를 수정하고, `Bash`이면 명령을 실행해 출력과 종료 상태를 돌려줍니다. |
| 5 | Qwen4 | 테스트 실패가 돌아오면 다시 조사할 수 있고, 작업이 끝나면 최종 응답을 생성합니다. |

이번 구성에서 `Glob`은 파일 이름 검색, `Grep`은 내용 검색, `Read`는 읽기, `Edit`는 기존 텍스트 교체, `Write`는 파일 쓰기, `Bash`는 명령 실행을 맡습니다. 모델 가중치는 그대로입니다. 여러 단계에 걸쳐 작업할 수 있는 이유는 **도구 실행 결과가 다음 모델 입력이 되기 때문**입니다.

## Claude Code, Codex CLI, Gemini CLI 비교

| 프로그램 | 모델과 실행기가 주고받는 것 | 파일과 명령을 누가 실행하는가 |
|---|---|---|
| Claude Code | `query.ts`가 모델 응답에서 `tool_use`를 찾아 실행기에 넘기고 `tool_result`를 다음 요청에 포함합니다. | 도구 실행기가 입력과 권한을 확인하고 등록된 파일·셸 도구를 호출합니다. 동시 실행 가능한 읽기와 순서가 필요한 편집을 구별합니다. [원본 루프](https://github.com/anthhub/claude-code/blob/4b9d30f7953273e567a18eb819f4eddd45fcc877/src/query.ts) · [도구 실행 순서](https://github.com/anthhub/claude-code/blob/4b9d30f7953273e567a18eb819f4eddd45fcc877/src/services/tools/toolOrchestration.ts) |
| Codex CLI | 일반적인 OpenAI 구성에서 모델에 Responses API로 요청을 보내고 함수 호출 결과를 다음 입력으로 돌려줍니다. | Codex 실행기가 셸과 패치 도구를 제공하고, 설정된 샌드박스와 승인 정책을 적용합니다. [OpenAI의 에이전트 루프 설명](https://openai.com/index/unrolling-the-codex-agent-loop/) · [CLI 소스](https://github.com/openai/codex) |
| Gemini CLI | CLI의 코어가 모델에 도구 선언을 보내고 함수 호출을 받아 실행 결과를 대화에 추가합니다. | 도구 레지스트리에서 구현을 찾고 스케줄러가 정책 확인, 승인, 실행, 결과 반환을 관리합니다. [Gemini CLI 코어](https://geminicli.com/docs/core/) · [스케줄러 소스](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/scheduler/scheduler.ts) |

세 프로그램의 작업 방식은 비슷합니다. 같은 모델이라도 제공한 도구, 어떤 파일을 대화에 포함하는지, 테스트 실패를 얼마나 정확히 돌려주는지에 따라 결과가 달라집니다. 이 구현은 Claude Code 계열 도구와 승인 로직을 사용합니다. 여기서 검증한 범위는 로컬 파일 검색·편집·생성과 테스트 실행입니다.

## 어떤 소스를 실행하는가

| 로컬 경로 | 출처 및 용도 |
|---|---|
| 비교용 upstream/claude-code (배포 제외) | 2026년 3월 소스맵을 통해 노출된 코드의 비공식 스냅샷. 비교용 사본은 실행에 필요하지 않습니다. 고정 커밋은 `4b9d30f7953273e567a18eb819f4eddd45fcc877`입니다. [원본 미러](https://github.com/anthhub/claude-code/tree/4b9d30f7953273e567a18eb819f4eddd45fcc877) |
| [openclaude](openclaude) | 빌드 설정과 모델 어댑터를 복원한 포크의 고정 커밋 `1c53a5ef9dada8261114c2f8c87792305c7a58ef`을 바탕으로 Qwen4에 맞게 조정했습니다. Bun 1.3.11로 빌드한 `dist/cli.mjs`를 Node.js 26.10.0으로 실행합니다. [복원 포크](https://github.com/sumedhkumar/openclaude/tree/1c53a5ef9dada8261114c2f8c87792305c7a58ef) |
| [launch.mjs](launch.mjs) | 로컬 모델 별칭과 서버 컨텍스트를 확인하고 위 빌드 결과를 시작합니다. 설정과 대화 기록은 작업 폴더의 `.agent/cli/config/`에 보관합니다. |

에이전트 루프와 기본 파일 도구는 복원 소스에 들어 있습니다. 이 설치본의 도구 실행기는 Qwen4용 작업 폴더 검사도 수행합니다. [요청 루프](openclaude/src/query.ts) · [도구 실행기](openclaude/src/services/tools/toolExecution.ts) · [경로 검사](openclaude/src/services/tools/qwenWorkspace.ts)

로컬 연결부는 [providerConfig.ts](openclaude/src/services/api/providerConfig.ts)와 [openaiShim.ts](openclaude/src/services/api/openaiShim.ts)에 있습니다. Qwen4 프로필은 본 요청과 보조 모델 요청을 같은 로컬 서버의 `qwen4`로 보냅니다. 어댑터는 원래 도구 호출 형식과 추론 서버의 OpenAI 호환 JSON 형식을 양방향 변환합니다. 도구의 필수 인자와 선택 인자를 유지하고, 여섯 도구의 설명을 짧게 보내 코드와 테스트 결과가 들어갈 공간을 확보했습니다.

서버의 기본 대화 한도는 500,000토큰입니다. 일반 출력은 기본 81,920토큰, 자동·수동 요약 출력은 세션 컨텍스트의 10%인 최대 50,000토큰입니다. 로컬 Qwen의 자동 출력 한도는 세션 컨텍스트의 ¼과 81,920 중 작은 값입니다. 기본 입력 예산은 418,080토큰이며 자동 요약은 376,272토큰부터 준비하고 415,080토큰에서 기다립니다. 긴 입력은 처리 시간과 메모리 사용량을 늘릴 수 있습니다. 실행기는 시작할 때 서버에서 실제 한도를 읽습니다. 기존 CLI에서는 종료 후 같은 프로젝트에서 `qwen --continue`로 다시 열고 `/options`로 확인하세요. [대화 크기 계산](openclaude/src/utils/context.ts) · [자동 요약 시점](openclaude/src/services/compact/autoCompact.ts)

소스를 수정한 뒤에는 다음 명령으로 다시 빌드하세요.

```sh
cd ~/llm/qwen4/agent/openclaude
../bin/bun run scripts/build.ts
```

## 이 Mac에서 검증한 작업

임시 Python 프로젝트에 50,000원부터 무료배송이어야 하는 함수를 두고 비교 연산자를 `>`로 설정했습니다. 에이전트가 직접 테스트를 실행해 `AssertionError: 3000 != 0`을 받았고, 구현과 테스트를 읽은 뒤 `>=`로 수정했습니다. 같은 테스트를 다시 실행해 통과를 확인하고 `RESULT.txt`에 무료배송 기준을 썼습니다. 이어서 에이전트 밖에서도 같은 테스트를 실행해 49,999원, 50,000원, 50,001원 세 조건을 확인했습니다.

실패 메시지를 모델이 읽을 수 있도록 복원 포크의 [빌드 설정](openclaude/scripts/build.ts)에서 셸 진단을 담당하는 런타임을 실제 설치된 패키지로 연결했습니다. 모델이 받은 도구 결과에 실패 원문과 재실행 후의 `OK`가 모두 포함된 것을 확인했습니다.

별도 검색 시험에서는 `claude`, `codex`, `rg`가 모두 없는 터미널 경로에서 시작했습니다. 에이전트가 함께 설치한 ripgrep 16.0.0으로 `Glob`과 `Grep`을 실행해 임시 파일의 상수값 `LOCAL-4931`을 찾아냈습니다. [ripgrep 배포본](https://github.com/BurntSushi/ripgrep/releases/tag/16.0.0)
