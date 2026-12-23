# macOS에서 소스 복원과 빌드

검증 환경은 Apple Silicon, Xcode Command Line Tools, Node.js 26, Bun 1.3.11, Python 3.9 이상, Rust와 Cargo, ripgrep입니다. 아래 명령은 저장소 루트에서 실행하세요. 시스템에 설치된 프로그램을 사용하며 추론 서버나 외부 서비스를 자동으로 시작하지 않습니다.

## 1. 소스 구성

독자적으로 추가한 CLI 파일은 `agent/openclaude/` 아래에서 바로 검토할 수 있습니다. 기존 파일에 적용된 변경은 `agent/overlay/openclaude.changes.json`에 저장했습니다. 각 항목은 원본 줄의 시작 위치(0부터), 끝 위치(미포함), 교체할 줄 순입니다. 개발용 원본 사본, 모델 가중치, 세션, 자격 증명, 실제 프로젝트의 검증 결과는 포함하지 않습니다.

전체 CLI를 빌드하려면 [기반 버전과 출처](agent/README.md)를 확인하고 사용할 권한이 있는 OpenClaude 체크아웃을 별도로 준비합니다. 아래 `BASE`는 저장소 밖에 둔 깨끗한 체크아웃의 절대 경로입니다. 고정 버전은 `1c53a5ef9dada8261114c2f8c87792305c7a58ef`입니다.

```sh
BASE=/absolute/path/to/openclaude
python3 agent/overlay/openclaude_overlay.py restore "$BASE"
python3 agent/overlay/openclaude_overlay.py check "$BASE"
```

복원 도구는 원본 커밋과 변경 파일의 SHA-256을 확인합니다. 작업 중인 파일과 내용이 다르면 덮어쓰지 않고 중단합니다. 기반 파일을 수정했다면 `python3 agent/overlay/openclaude_overlay.py export "$BASE"`로 변경분을 갱신하고 커밋 전 `check`를 실행하세요. 새로 만든 파일은 `git status`로 추적 여부를 확인하고 필요하면 `.gitignore`의 예외 목록을 갱신하세요.

## 2. 도구와 CLI 빌드

```sh
install -m 755 "$(command -v bun)" agent/bin/bun
install -m 755 "$(command -v rg)" agent/bin/rg
/usr/bin/clang -O2 -Wall -Wno-deprecated-declarations -framework CoreServices -framework CoreFoundation agent/worktree/tree-events.c -o agent/bin/tree-events
./agent/native/build.sh
agent/bin/qwen browser setup
agent/bin/qwen browser status
if [ -f agent/plugins/documents/src/cli.mjs ]; then
  agent/bin/qwen doc setup
  agent/bin/qwen doc status
fi
(cd agent/knowledge && npm ci --ignore-scripts)
(cd agent/openclaude && ../bin/bun install --frozen-lockfile --ignore-scripts && ../bin/bun run scripts/build.ts)
export PATH="$PWD/agent/bin:$PATH"
qwen manual skills
```

[문서 플러그인 사용법과 형식별 편집 범위](agent/plugins/documents/README.md)를 참고하세요. 새 Qwen 세션에서 내장 플러그인을 불러옵니다.

[공통 브라우저](doc/tech/visual-quality.md#공통-헤드리스-브라우저)는 각 설치본의 `agent/visual`에 고정 버전 패키지를 준비하고 전용 Headless Shell을 `.cache`에 설치합니다. 첫 설치와 버전 변경에는 네트워크가 필요합니다. 프로젝트마다 설치할 필요는 없습니다.

[로컬 지식 검색](doc/tech/knowledge.md)의 벡터 기능은 `qwen knowledge setup`으로 다국어 모델을 한 번 내려받아 준비합니다. 네트워크 없이 설치할 때는 이 단계를 생략하고 FTS5를 사용할 수 있습니다. 각 프로젝트 루트에서 `qwen knowledge status`로 검색 상태를 확인합니다.

## 3. 모델과 테스트

데스크탑 작업은 [공통 실행부](doc/tech/desktop.md)와 [선택 패키지](agent/addons/README.md)로 나뉩니다. `qwen browser setup`은 화면을 띄우는 Chromium과 헤드리스 셸을 같이 설치합니다. 코어 배포에서는 `agent/addons`를 제외할 수 있습니다. 특정 패키지를 포함하면 그 패키지가 사용하는 `_shared` 모듈도 같이 배포하세요. `qwen life plugins`로 설치 결과와 프로젝트 활성 상태를 분리해 확인합니다.

[모델 안내](README.md)에 따라 [models.json](config/models.json)의 `default` 항목에 지정된 `files.model`을 `models/` 아래에 두고 llama.cpp 실행 파일과 라이브러리를 준비합니다. 이 Mac의 `runtime/`은 macOS arm64 빌드 `b13171`입니다. Qwen4를 쓰려면 `models/qwen4/`에 GGUF 분할 파일과 해당 엔진의 이미지 프로젝터, Splash를 쓸 경우 DFlash2 초안 모델도 준비합니다. [관리 모델 설정](doc/tech/harness.md#관리-모델-설정)에서 각 엔진의 경로와 전환 방법을 확인하세요.

아래 명령은 서버를 기동하지 않고 선택된 모델의 인자를 한 줄에 하나씩 보여 줍니다. JSON 변경은 다음 기동부터 적용됩니다. 하네스의 소스 코드를 변경했다면 2절의 번들 빌드도 다시 실행합니다.

```sh
python3 -IB agent/model/model_config.py serve-args | tr '\0' '\n'
```

```sh
(cd agent/openclaude && ../bin/bun test src/services/api/openaiShim.test.ts)
(cd agent && python3 -I -m unittest discover -s tests -p 'test_*.py')
# 전체 CLI 통합 테스트는 이 설치본의 서버와 브라우저 환경이 필요합니다.
(cd agent && node --test --test-concurrency=2 tests/**/*.test.mjs)
```

M2는 macOS에서 `agent/native/build.sh`로 다시 빌드한 모듈이 필요합니다. Python 관리 클라이언트는 Homebrew OpenSSL의 libcrypto를 사용합니다. 게이트웨이의 코드표와 Python 파일을 배포하고 OpenClaude 번들을 다시 빌드하세요. 이전 TCP 서버는 전환 전에 오너가 종료합니다. 새 종료 명령은 게이트웨이가 관리하는 엔진만 종료합니다.

가짜 엔진만 쓰는 검증은 다음과 같습니다. [프로토콜과 실제 환경 점검](doc/tech/model-protocol.md)도 확인하세요.

```sh
(cd agent && node --test tests/model/*.test.mjs)
(cd agent && python3 -IB -m unittest discover -s tests/model -p 'test_*.py')
```

## 외부 자료

- [Unslop](https://heydamir.design/unslop)은 Damir Sokolovsky의 작업으로 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 표시와 함께 `agent/defaults/skills/unslop`에 원본을 포함했습니다.
- 외부 엔진과 도구에는 각각의 이용 조건이 적용됩니다. ripgrep의 고지문은 `agent/bin/`, llama.cpp의 고지문은 `runtime/LICENSE`에 보관합니다.
