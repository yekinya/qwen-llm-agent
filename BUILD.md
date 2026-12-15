# macOS에서 소스 복원과 빌드

검증 환경은 Apple Silicon, Xcode Command Line Tools, Node.js 26, Bun 1.3.11, Python 3.9 이상, Rust와 Cargo, ripgrep입니다. 아래 명령은 저장소 루트에서 실행하세요. 시스템에 설치된 프로그램을 사용하며 추론 서버나 외부 서비스를 자동으로 시작하지 않습니다.

## 1. 소스 구성

독자적으로 추가한 CLI 파일은 `agent/openclaude/` 아래에서 바로 검토할 수 있습니다. 기존 파일에 적용된 변경은 `agent/openclaude.changes.json`에 저장했습니다. 각 항목은 원본 줄의 시작 위치(0부터), 끝 위치(미포함), 교체할 줄 순입니다. 개발용 원본 사본, 모델 가중치, 세션, 자격 증명, 실제 프로젝트의 검증 결과는 포함하지 않습니다.

전체 CLI를 빌드하려면 [기반 버전과 출처](agent/README.md)를 확인하고 사용할 권한이 있는 OpenClaude 체크아웃을 별도로 준비합니다. 아래 `BASE`는 저장소 밖에 둔 깨끗한 체크아웃의 절대 경로입니다. 고정 버전은 `1c53a5ef9dada8261114c2f8c87792305c7a58ef`입니다.

```sh
BASE=/absolute/path/to/openclaude
python3 agent/openclaude_overlay.py restore "$BASE"
python3 agent/openclaude_overlay.py check "$BASE"
```

복원 도구는 원본 커밋과 변경 파일의 SHA-256을 확인합니다. 작업 중인 파일과 내용이 다르면 덮어쓰지 않고 중단합니다. 기반 파일을 수정했다면 `python3 agent/openclaude_overlay.py export "$BASE"`로 변경분을 갱신하고 커밋 전 `check`를 실행하세요. 새로 만든 파일은 `git status`로 추적 여부를 확인하고 필요하면 `.gitignore`의 예외 목록을 갱신하세요.

## 2. 도구와 CLI 빌드

```sh
install -m 755 "$(command -v bun)" agent/bin/bun
install -m 755 "$(command -v rg)" agent/bin/rg
/usr/bin/clang -O2 -Wall -Wno-deprecated-declarations -framework CoreServices -framework CoreFoundation agent/tree-events.c -o agent/bin/tree-events
./agent/native/build.sh
(cd agent/visual && npm ci --ignore-scripts)
(cd agent/openclaude && ../bin/bun install --frozen-lockfile --ignore-scripts && ../bin/bun run scripts/build.ts)
export PATH="$PWD/agent/bin:$PATH"
qwen manual skills
```

## 3. 모델과 테스트

[모델 안내](README.md)와 [실행기](run.sh)에 맞춰 `models/`에 GGUF 분할 파일, 선택한 엔진의 이미지 프로젝터와 필요한 초안 모델을 준비합니다. 기본 엔진은 Splash입니다. llama.cpp를 선택하거나 터미널 채팅을 사용할 때는 macOS용 llama.cpp 실행 파일과 대응 라이브러리를 `runtime/`에 설치합니다. 자세한 실행 옵션은 [개발 및 실행](doc/tech/guide-dev.md)을 참조하세요.

```sh
(cd agent/openclaude && ../bin/bun test src/services/api/openaiShim.test.ts)
(cd agent && python3 -IB -m unittest discover -s tests -p 'test_*.py')
# 전체 CLI 통합 테스트는 이 설치본의 서버와 브라우저 환경이 필요합니다.
(cd agent && node --test --test-concurrency=2 tests/*.test.mjs)
```

포트 40401에서 다른 설치본의 추론 서버가 실행 중이면 CLI가 연결을 거절합니다. 사용 중인 서버를 중단하기 전에 진행 중인 작업을 확인하세요.

## 외부 자료

- [Unslop](https://heydamir.design/unslop)은 Damir Sokolovsky의 작업으로 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 표시와 함께 `agent/defaults/skills/unslop`에 원본을 포함했습니다.
- 외부 엔진과 도구에는 각각의 이용 조건이 적용됩니다. ripgrep의 고지문은 `agent/bin/`, llama.cpp의 고지문은 `runtime/LICENSE`에 보관합니다.
