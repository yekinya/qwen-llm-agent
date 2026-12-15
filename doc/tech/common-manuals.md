# Qwen4 공통 매뉴얼과 작업 결과

## 사용법

설치된 `qwen`을 사용하는 프로젝트에 공통으로 적용된다. 실행 중인 대화는 종료 후 같은 폴더에서 `qwen --continue`로 재개한다. 프로젝트마다 문서를 복사할 필요가 없다.

터미널에서 아래 명령은 Node.js로 문서만 조회한다. 모델 호출, 패키지 설치, 전원 변경을 하지 않는다.

```sh
qwen manual
qwen manual development
qwen manual commands
qwen manual quality
qwen manual git
qwen manual skills
qwen manual website
qwen manual b2b
qwen manual b2c
qwen manual b2c story
qwen manual game
qwen manual landscape
qwen manual detail
qwen manual vegetation
qwen manual terrain
qwen manual contact
qwen manual textures
qwen manual diagnostics
qwen manual "MCP로 Codex 인증과 실제 호출 확인"
qwen manual --os macos "잠자기 방지"
qwen manual --os linux "잠자기 방지"
qwen manual --os linux "Python 설치"
```

대화 중에는 `/manual`, `/manual --os linux system`을 쓴다. 미리보기는 다음 요청의 설정을 변경하지 않는다. 실행 요청에서는 “Ubuntu에서”, “맥에서”처럼 대상을 적는다. 진행 중인 작업은 `/threads`, 같은 세션에서 끝난 최근 작업은 `/result` 또는 “어떻게 됐어?”로 확인한다. `/evaluation`은 소요 시간과 호출량을 보여 준다.

## 어떤 문서를 읽는가

[선택기](../../agent/defaults/manuals/index.mjs)는 요청문을 정규화하고 작업 목적과 결과물 유형에 맞는 주제와 참고 자료를 고른다. 빌드 정의·소스 파일을 다루거나 빌드·테스트 명령을 호출하면 작업 종류를 다시 판단한다. 명령·파일 내용이나 오류 로그를 추가 시스템 지침으로 삽입하지 않는다. 실행기 배포 디렉터리 아래의 선택된 파일만 열어 지침에 넣는다. 프로젝트 규칙, 사용자가 지정한 스킬과 도구 권한은 그대로 적용한다. 프로젝트별 버전, 저장소 위치, 테스트 명령과 산출물 경로는 프로젝트 문서에 둔다.

| 요청 | 공통 주제 | 추가 자료 |
|---|---|---|
| 구현·변경·테스트 | [development](../../agent/defaults/manuals/development/SKILL.md) | [빌드 정의와 명령 선택](../../agent/defaults/manuals/development/references/commands.md) |
| 동작과 산출물 검증 | [quality](../../agent/defaults/manuals/quality/SKILL.md) | [함수·CLI·서버·데이터·빌드](../../agent/defaults/manuals/quality/references/software.md) |
| 상태, 브랜치, 커밋, 충돌, 동기화 | [git](../../agent/defaults/manuals/git/SKILL.md) | 저장소별 규칙 확인 |
| 스킬 등록·검색·설치·사용 | [skills](../../agent/defaults/manuals/skills/SKILL.md) | 설치 원본 선택과 실행 환경 확인 |
| 도구 등록, 연결, 실제 호출 | [mcp](../../agent/defaults/manuals/mcp/SKILL.md) | 외부 모델을 함께 지정하면 llm |
| 모델 인증과 코드 위임 | [llm](../../agent/defaults/manuals/llm/SKILL.md) | 이미지 생성을 요청하면 [image](../../agent/defaults/manuals/image/SKILL.md) |
| Node.js 및 의존성 | [node](../../agent/defaults/manuals/node/SKILL.md) | 프로젝트 잠금 파일과 실행 스크립트 |
| 개발 환경 | [runtime](../../agent/defaults/manuals/runtime/SKILL.md) | Python, JVM, Go·Rust·.NET, 모바일 중 일치한 자료 |
| 패키지 관리자 | [packages](../../agent/defaults/manuals/packages/SKILL.md) | macOS 또는 Linux |
| 경로, 아키텍처, 권한 | [environment](../../agent/defaults/manuals/environment/SKILL.md) | macOS 또는 Linux |
| 잠자기, 전원, 서비스, 예약, 포트 | [system](../../agent/defaults/manuals/system/SKILL.md) | macOS 또는 Linux |
| 웹사이트·3D 게임·조경 | [quality](../../agent/defaults/manuals/quality/SKILL.md) | [분야별 자료 선택과 브라우저 검수](visual-quality.md) · [근접·동작 검수](../../agent/defaults/manuals/quality/references/detail.md) |
| 3D 자연 환경 | [식생과 지형](natural-scenes.md) | [접촉과 비산](../../agent/defaults/manuals/quality/references/contact.md) · [GPT 이미지 MCP로 텍스처 준비](../../agent/defaults/manuals/image/references/textures.md) |
| 웹 스타일과 코드 | [웹 스타일 가이드](web-design.md) | [업무 화면](../../agent/defaults/manuals/quality/references/web-business.md) · [B2C 여섯 방향](../../agent/defaults/manuals/quality/references/web-consumer.md) · [팔레트](../../agent/defaults/manuals/quality/references/web-palette.md) · [코드 예시](../../agent/defaults/manuals/quality/references/web-code.md) |
| Docker와 Compose | [containers](../../agent/defaults/manuals/containers/SKILL.md) | 컨텍스트 및 데몬 확인 |
| 장애 진단·복구 | [diagnostics](../../agent/defaults/manuals/diagnostics/SKILL.md) | [원인별 최소 확인](../../agent/defaults/manuals/diagnostics/references/triage.md)과 실패 후 재검증. [메인 스케줄러의 판정과 재시도 한도](incident-recovery.md) |

최대 5개 주제, 본문 합계 4,100자까지 사용한다. 한도를 넘는 문서는 중간에서 자르지 않고 건너뛴다. 작업 종류나 실패 상태가 바뀌면 문서를 다시 선택한다. 오류가 나면 진단 절차를 우선하고 빌드 단계에는 명령 선택표를, 화면 검수 단계에는 시각 기준을 우선한다. 단순 조회나 매뉴얼과 무관한 일반 대화에는 공통 문서를 일괄 주입하지 않는다.

### 작업 도중 스킬이 필요한 경우

“이름 스킬을 다운받아서 작업해”처럼 설치와 작업을 함께 요청하면 프로젝트 등록부터 검사한다. 미등록이면 지정한 원본이나 설치 도구를 확인하고, 별도 지정이 없으면 스킬 카탈로그에서 찾는다. 직접 지정한 ID와 정확히 일치하는 원본이 하나이고 카탈로그가 검증한 경우 기존 권한 범위 안에서 설치를 진행한다. 한글 발음을 모델이 영문 ID로 추정했거나 원본이 여러 개면 저장소와 버전을 보고 선택한다.

사용만 요청했을 때 미등록이면 **검색 후 설치**로 해당 스킬에 한해 검색과 설치를 요청할 수 있다. “설치하고 진행해”도 같은 의미다. **환경 다시 확인**은 등록 상태와 이미 요청한 검색을 다시 확인한다. 직접 입력에 로컬 원본을 주려면 프로젝트 안의 `./skills/이름`처럼 지정한다.

등록이 확인되면 스킬을 열고 별도 실행기나 패키지가 필요한지 확인한 뒤 원래 작업을 이어 간다. 검색 실패, 권한 거절, 설치 후 미등록, 실행기 누락을 구별해 보고한다.

### 운영체제 선택

1. 호스트는 Node.js의 `process.platform`으로 확인한다. `darwin`은 macOS, `linux`는 Linux다. 사용자가 지정한 OS가 없으면 호스트를 대상으로 한다.
2. OS 지정이나 배포판 이름이 있으면 그 대상의 자료를 고른다. Linux에서는 실제 호스트의 `/etc/os-release`, 설치된 패키지 관리자, systemd 및 logind의 유무를 확인한다. 두 OS가 등장하면 양쪽 내용을 구분한다.
3. 대상이 호스트와 다르거나 복수 또는 미지원이면 현 호스트의 전원·서비스·패키지 명령에 실행 제한을 적용한다. [명령 판별](../../agent/openclaude/src/local/requestMode.ts)은 알려진 명령의 오실행을 줄이는 보조 검사다. 기존 샌드박스와 권한 검사가 계속 적용된다.
4. 하위 작업은 오너의 대상 OS를 유지하며 담당 요청으로 주제를 고른다. Linux용 매뉴얼과 선택기는 독립적으로 조회할 수 있다. 현재 CLI의 Seatbelt, 워크트리 이벤트 수집기 등은 macOS용이다.

## 작업 처리와 검증

- 단순 조회와 한 가지 목표를 가진 실행은 메인에서 처리한다. 분업을 직접 요청한 경우, 프로젝트 스펙 구현이나 설계처럼 의존 관계가 있는 작업에는 기존 계획 경로를 쓴다. 명시적 파일 두 개의 비교는 한 작업자에게 묶어서 읽게 할 수 있다.
- 설치와 프로젝트 검사는 필요한 조건과 승인 절차를 유지한다. “구현 방법은 스스로 판단해”만으로 npm 테스트 의존성을 설치하지 않는다. 설치가 승인돼도 실제 경로와 버전 확인이 남는다.
- [호출 근거](../../agent/openclaude/src/local/executionEvidence.ts)는 종료 코드 표식, 테스트 실패 출력, Codex 완료 이벤트, MCP 도구 호출, brew 조회 등을 구분한다. 이미지 요청에 파일 경로가 있으면 작업 폴더 안의 PNG 변경 시각과 헤더를 확인한다. 헤더만으로 전체 파일의 유효성, 이미지 내용 또는 생성 출처를 입증할 수 없다. 지원하지 않는 형식의 이벤트나 래퍼는 미확인으로 표시될 수 있다.
- 도구 호출을 흉내 낸 XML은 텍스트로 취급한다. 아무 도구도 실행되지 않았을 때 한 번만 응답 형식을 교정한다. 작업을 이미 실행했으면 재실행하지 않고 확인한 결과와 실패를 보고한다.
- [세션 이력](../../agent/openclaude/src/local/taskReview.ts)은 `.agent/history.noindex/<세션>/<작업>.json`에 있다. `mode`, `manuals`, `failures`, `childFailures`, `outcome`으로 경로와 근거를 확인한다. 하위 작업의 `reported`는 부모에게 인계했다는 뜻이다. 실패 횟수는 복구 후에도 남는다. 최종 판단은 미해결 문제와 구분해 읽는다. 이전 형식의 세션은 저장된 평가까지만 조회된다.

## 공통 규칙과 프로젝트 정보의 경계

공통 지침에 넣을 것은 판단 방법과 확인 순서다. 저장소명, 특정 스펙 ID, 특정 경로와 화면 소재는 프로젝트의 지침·설정·인수 조건에 둔다. 도구나 프레임워크의 이름은 직접 관찰한 빌드 정의에 맞는 명령을 고르는 근거로 사용한다.

| 단계 | 반복해서 사용할 판단 | 프로젝트에서 확인할 값 |
|---|---|---|
| 착수 | 요청한 결과를 검증 가능한 입력과 기대로 정리한다. | 대상 모듈과 변경 범위, 기존 정상 동작 |
| 실행 | 위치와 도구를 확인하고 한 단계의 결과를 다음 단계에 연결한다. | 래퍼, 버전, 목표, 실행 인자와 산출물 경로 |
| 품질 | 핵심 동작과 경계 조건을 같은 환경에서 비교한다. | 실제 입력·화면·호출부·허용 오차 |
| 장애 | 최초 실패의 증거를 남기고 조건이 바뀐 뒤 같은 검사로 확인한다. | 종료 코드, 오류 위치, 변경된 입력, 미완료 범위 |

새 실패 사례는 재현 테스트로 남긴다. 지침을 추가하기 전 다른 이름과 디렉터리를 가진 두 프로젝트에도 같은 판단이 맞는지, 무관한 요청에는 로드되지 않는지 확인한다. 실행기의 자동 재시도 범위와 권한은 [장애 대응 절차](incident-recovery.md)를 따른다. 매뉴얼은 도구에 권한을 추가하거나 실제 성공을 보장하지 않는다.

## 변경과 회귀 검사

공통 문서는 `agent/defaults/manuals/<주제>/SKILL.md`에 두고 추가 자료는 같은 폴더의 `references/`에 둔다. 선택 규칙이나 실행기 코드를 수정했다면 번들을 다시 빌드한다. 문서 본문만 바뀌면 새 작업에서 다시 읽는다.

```sh
cd ~/llm/qwen4/agent
node --test tests/manuals.test.mjs
(cd openclaude && ../bin/bun run scripts/build.ts)
node --test --test-concurrency=2 tests/*.test.mjs
python3 -IB -m unittest discover -s tests -p 'test_*.py'
```

주요 동작은 [Git 상태 조회](https://git-scm.com/docs/git-status), [MCP 도구 명세](https://modelcontextprotocol.io/specification/latest/server/tools), [Homebrew 명령](https://docs.brew.sh/Manpage), [npm ci](https://docs.npmjs.com/cli/v11/commands/npm-ci/), [systemd-inhibit](https://www.freedesktop.org/software/systemd/man/latest/systemd-inhibit.html) 및 대상 호스트의 도움말에서 확인한다.
