# Geurim Agent

Apple Silicon Mac에서 로컬 추론 서버를 사용하는 로컬 코딩 에이전트입니다. 명령줄에서 프로젝트 파일을 읽고 수정하며, 작업 분담과 실행 권한, 테스트 결과, 장애 복구를 관리합니다. 등록된 세션과 허브가 유닉스 소켓으로 [모델 게이트웨이](doc/tech/model-protocol.md)에 연결합니다.

[소스 복원과 빌드](BUILD.md) · [하네스와 로컬 모델 선택](doc/tech/harness.md) · [CLI 사용법](doc/tech/guide-dev.md) · [작업별 매뉴얼](doc/tech/common-manuals.md) · [기여 방법](CONTRIBUTING.md)

처음 설치할 때는 **[빌드 안내](BUILD.md)** 를 먼저 읽어 주세요. 모델, 실행 바이너리, 외부 기반 소스는 별도로 준비합니다. 아래 예시의 `~/llm/geurim-agent`는 저장소를 내려받은 경로로 바꿔 사용하세요.

## 로컬 모델과 채팅

채팅과 CLI 에이전트의 운영 방식, 구동 사양, 파일 권한은 [프로젝트 문서 안내](agent.md)에서 찾을 수 있습니다.

**기본 모델은 Qwen4이며 Splash로 실행합니다.** [models.json](config/models.json)의 `default`가 모델을 선택합니다. 엔진, 소켓 이름, 가중치 경로, 메모리 모드와 사고 강도도 이 파일에서 조정합니다. [설정 방법과 실측 근거](doc/tech/harness.md#관리-모델-설정)

| 명령 | 동작 |
|---|---|
| `qwen model status` | 기본 모델, 실행 중인 모델·엔진, 연결 종류·수, 대기열, 모드와 컨텍스트 확인 |
| `qwen model rotate-key` | 전송 토큰을 교체하고 모든 연결 종료 |
| `qwen model muse-glimmer` | Glimmer와 llama.cpp 사용 |
| `qwen model qwen4` | Qwen4로 전환하고 마지막에 사용한 Qwen4 엔진 복원 |
| `qwen engine splash` 또는 `qwen engine llama` | Qwen4가 선택된 상태에서 엔진 변경 |

실행 중인 요청이 끝난 뒤 전환하세요. 전환에 실패하면 이전 설정으로 복구합니다. 열린 CLI에서는 작업을 마치고 `/exit` 후 `qwen --continue`로 다시 연결하세요. 새 작업은 프로젝트 폴더에서 기존 명령 `qwen`으로 시작합니다.

## 채팅 시작

프로젝트 폴더에서 `qwen`을 실행하면 게이트웨이가 시작되고 기본 모델을 적재합니다. 대화만 하려면 `~/llm/geurim-agent/run.sh chat`을 사용하세요. 이 명령은 내장 도구를 끈 CLI 세션을 엽니다. 브라우저에서 모델에 직접 접속하는 기능은 종료했습니다.

`./run.sh serve`는 게이트웨이를 미리 시작합니다. `/exit`로 세션을 마쳐도 게이트웨이는 계속 실행됩니다. 모든 요청이 끝난 뒤 `./run.sh stop`으로 종료할 수 있습니다. 단독 모드는 컨텍스트 500,000으로 설정했습니다. 공존 시에는 Qwen4와 Glimmer가 각각 262,144와 131,072를 사용합니다. 추가 모델이 300초간 유휴 상태이면 내리고 기본 모델이 쉴 때 단독 설정을 복원합니다.

## 어떤 파일이 무엇을 하는가

Glimmer 파일은 `models/muse-glimmer/Muse-Glimmer-1.5-30B-Uncensored-Q6_K.gguf`(22.87GB)입니다. 다음 표는 **`models/qwen4/`** 에 함께 보관하는 Qwen4용 파일입니다.

| 파일명 | 크기 | 역할 |
|---|---:|---|
| `Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf` | 10.95MB | 실행할 때 지정하는 첫 조각. 모델 구조와 토크나이저 등의 정보를 담습니다. |
| `Qwen4-35B-A3B-Q4_K_M-00002-of-00003.gguf` | 27.99GB | 두 번째 모델 조각 |
| `Qwen4-35B-A3B-Q4_K_M-00003-of-00003.gguf` | 4.90GB | 세 번째 모델 조각 |
| `mmproj-Qwen4-35B-A3B-Q8_0.gguf` | 614.19MB | 이미지 입력을 모델이 처리할 수 있게 변환하는 llama.cpp용 비전 인코더와 프로젝터 |
| `Qwen4-35B-A3B-DFlash2/model.safetensors` | 790.33MB | Splash에서 다음 토큰 후보를 제안하며 Qwen4 본체가 검증합니다. [배포본](https://huggingface.co/incoai/Qwen4-35B-A3B-DFlash2/tree/c5a9152602aa9af9165e518f1df3aa09688217fe) |
| `mmproj-Qwen4-35B-A3B-BF16.gguf` | 902.82MB | Splash용 이미지 입력 프로젝터. [배포본](https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/tree/3260a77d6f04ad2a5b227b1915b6a1d148140fad) |

세 모델 조각을 같은 폴더에 두면 선택한 엔진이 함께 읽습니다. 표의 크기는 디스크에 저장되는 바이트를 반올림한 값입니다. 실행 중 메모리 사용량은 불러온 가중치, 대화 길이, 연산 버퍼에 따라 달라집니다. [GGUF 배포본 설명](https://huggingface.co/ggml-org/Qwen4-35B-A3B-GGUF)

## 질문을 보내면 일어나는 일

1. CLI가 이전 대화와 새 질문을 암호화해 `model.sock`으로 보냅니다. 게이트웨이가 모델 ID나 별칭을 확인하고 해당 엔진으로 전달합니다.
2. 서버는 채팅 템플릿으로 사용자 발화와 모델 답변을 구분하고, 텍스트를 모델의 어휘 단위인 **토큰**으로 바꿉니다. [채팅 템플릿 설명](https://huggingface.co/docs/transformers/en/chat_templating)
3. **Splash 또는 llama.cpp**가 GGUF의 가중치를 읽고 Apple GPU의 Metal 연산으로 다음 토큰의 확률을 계산합니다. 토큰을 하나 선택해 앞의 문장에 붙인 뒤 같은 계산을 반복하면, 화면에 답변이 이어집니다. `Q4_K_M`은 많은 가중치를 약 4비트로 저장하고 일부에는 다른 정밀도를 쓰는 양자화 방식입니다. [GGUF 형식](https://huggingface.co/docs/hub/en/gguf) · [Qwen4 모델 카드](https://huggingface.co/Qwen/Qwen4-35B-A3B)

모델이 파일 읽기를 요청하면 에이전트가 권한을 확인하고 읽은 결과를 모델에 돌려줍니다. 앱은 허브를 통해 요청합니다. [프로토콜과 접근 권한](doc/tech/model-protocol.md)

## Qwen4 배포본 비교

2026년 12월 11일 기준, Hugging Face의 Qwen 공식 계정에서 확인한 공개 Qwen4 가중치는 **35B-A3B의 BF16과 FP8**입니다. 모델 이름의 35B는 본체 규모, A3B는 토큰마다 그중 약 30억 개가 활성화된다는 뜻입니다. 별도로 약 200억 개의 n-gram 임베딩이 있어 파일 크기를 계산할 때도 이 부분을 포함해야 합니다. Qwen4-Max는 Alibaba Cloud에서 API로 제공하는 별도 모델입니다. [Qwen 공식 모델 카드](https://huggingface.co/Qwen/Qwen4-35B-A3B) · [Qwen4-Max](https://www.alibabacloud.com/help/en/model-studio/qwen4-max)

| 배포자 | 형식 | 모델 파일 합계 | 선택 기준 |
|---|---|---:|---|
| Qwen 공식 | BF16 | 113.65GB | 원본 정밀도. 이 Mac의 64GB 메모리보다 큽니다. [파일](https://huggingface.co/Qwen/Qwen4-35B-A3B/tree/main) |
| Qwen 공식 | FP8 | 60.17GB | FP8을 지원하는 서버용 GPU 환경에서 고려할 수 있습니다. [파일](https://huggingface.co/Qwen/Qwen4-35B-A3B-FP8/tree/main) |
| ggml-org | GGUF Q2_K | 27.86GB | llama.cpp에서 저장 공간을 더 줄이고 싶을 때 [파일](https://huggingface.co/ggml-org/Qwen4-35B-A3B-GGUF/tree/main) |
| ggml-org | **GGUF Q4_K_M** | **32.90GB** | **이 Mac에 설치한 버전.** 같은 저장소의 Q4_K도 32.90GB입니다. [파일](https://huggingface.co/ggml-org/Qwen4-35B-A3B-GGUF/tree/main) |
| ggml-org | GGUF Q8_0 | 49.00GB | 더 높은 정밀도를 원하고 메모리 여유가 있을 때 [파일](https://huggingface.co/ggml-org/Qwen4-35B-A3B-GGUF/tree/main) |
| Unsloth | GGUF UD-Q4_K_M / UD-Q6_K | 35.18 / 50.95GB | 텐서별로 정밀도를 다르게 배정한 배포본. 같은 비트 표기라도 배포자에 따라 용량이 다릅니다. [파일](https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF) |
| mlx-community | MLX 3 / 4 / 6비트, 텍스트 전용 | 24.32 / 31.26 / 45.14GB | Apple Silicon용 MLX 런타임에서 텍스트 대화에 쓸 때 [3비트](https://huggingface.co/mlx-community/Qwen4-35B-A3B-3bit-text) · [4비트](https://huggingface.co/mlx-community/Qwen4-35B-A3B-4bit-text) · [6비트](https://huggingface.co/mlx-community/Qwen4-35B-A3B-6bit-text) |
| mlx-community | MLX 4비트, 이미지 지원 | 32.16GB | MLX 환경에서 사진도 질문하고 싶을 때 [파일](https://huggingface.co/mlx-community/Qwen4-35B-A3B-4bit) |

GGUF 용량은 선택한 모델 조각의 합계입니다. 이미지 인식 파일과 생성 가속용 MTP 파일은 따로 배포됩니다. 공식판과 MLX의 용량은 각 저장소의 `.safetensors` 가중치 합계입니다. 긴 대화용 메모리는 별도로 필요합니다.

## 설치 출처

[Glimmer 배포본](https://huggingface.co/AtomicChat/Muse-Glimmer-1.5-30B-Uncensored-GGUF)은 Q6_K 한 파일을 사용합니다. Qwen4 모델은 `ggml-org/Qwen4-35B-A3B-GGUF`의 리비전 `a13293c9b6e09d4a3d767b3f5cad8e0b8491eb11`을 사용했습니다. 설치한 GGUF 네 파일 모두 SHA-256이 배포본과 일치했습니다. llama.cpp 엔진은 프로젝트의 `runtime/`에 설치한 macOS arm64 빌드 `b13171`을 사용합니다. [모델 저장소](https://huggingface.co/ggml-org/Qwen4-35B-A3B-GGUF) · [llama.cpp 실행기](https://github.com/ggml-org/llama.cpp/releases/tag/b13171)

## 프로젝트를 편집하는 코딩 에이전트

편집할 프로젝트 폴더에서 `qwen`을 실행하세요. 격리된 버전은 `qwen -w 이름`, 코딩 기능 목록은 `/coding`, 프로젝트의 스레드 현황은 `/threads`로 엽니다. 서버도 자동으로 시작합니다. 공개된 Claude Code 소스를 복원해 빌드한 로컬 프로그램이 선택한 모델을 호출하고 파일 도구와 테스트 명령을 실행합니다. [실행 예제와 Claude Code·Codex·Gemini CLI 구조 비교](agent/README.md)

## 이 Mac에서 확인한 결과

| 실행 경로 | 입력 | Qwen4의 실제 답변 |
|---|---|---|
| Safari 채팅 | “안녕! 한국어로 짧게 인사해 줘.” | “안녕하세요! 만나서 반갑습니다. 오늘 하루는 어떻게 보내고 계신가요?” |
| 터미널 채팅 | 대한민국의 수도를 도시 이름으로만 답하도록 요청 | “서울” |
| 로컬 API, 이어지는 대화 | 첫 메시지에 목요일 오전 열 시 회의를 알려준 뒤, 두 번째 메시지에서 시간을 다시 질문 | “목요일 오전 열 시입니다.” |
| 로컬 API, 이미지 첨부 | 흰 바탕에 빨간 원이 있는 그림을 주고 색과 모양을 질문 | “빨간색 원” |

Safari 채팅 화면에 표시된 인사 답변의 생성 속도는 초당 45.51토큰이었습니다. 21토큰짜리 답변 한 건의 측정값입니다.
