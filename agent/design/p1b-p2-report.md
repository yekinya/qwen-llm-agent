# P1b와 P2 검수 기록

2026-12-21 · [설계와 지시문](../../doc/tech/persona.md) · [설정 안내](../../config/README.md)

## 같은 환경에서의 전후 비교

| 검사 | 시작 | P1b 완료 | P2 완료 |
|---|---:|---:|---:|
| 개인화 통과 / 전체 | 82 / 82 | 172 / 172 | 184 / 184 |
| Node 통과 / 전체 | 402 / 479 | 492 / 569 | 504 / 581 |
| Node 실패 / 건너뜀 | 70 / 7 | 70 / 7 | 70 / 7 |
| Python 통과 / 전체 | 46 / 49 | 46 / 49 | 46 / 49 |
| Python 오류 | 3 | 3 | 3 |
| 새 실패 | — | 0 | 0 |
| 사라진 실패 | — | 0 | 0 |

각 단계에서 실행 시간이 붙은 접미사만 제거하고 테스트 이름과 중복 횟수를 비교했다. P1b 검증을 마친 뒤 P2를 시작했다. 검수자가 추가한 세션 등록 유지 테스트도 통과했다. Bun 번들 빌드는 두 단계 모두 성공했다. 쉘 문법과 평가 스크립트 구문 검사도 통과했다.

전체 검사는 agent 폴더에서 PATH 앞에 /opt/homebrew/bin을 붙여 실행했다. 단계마다 임시 HOME과 QWEN_HUB_HOME을 따로 썼다. NODE_OPTIONS로 실제 CLI 세션·화면·키체인·일부 외부 명령 실행을 차단하고 루프백 수신 뒤 대기하는 browser-flow 테스트 파일은 12초로 제한했다. 기존 실패에는 소켓 수신 제한, 중첩 샌드박스와 자식 명령 차단이 포함된다. 이전 P1 문서의 수치와 직접 비교하지 않고 이번 시작 시점과 대조했다.

```sh
node --test --test-concurrency=2 tests/**/*.test.mjs
python3 -I -m unittest discover -s tests -p 'test_*.py'
node --test tests/persona/*.test.mjs
node --check tools/persona/eval.mjs
bash -n bin/qwen-local-cli.sh
cd openclaude && ../bin/bun run scripts/build.ts
```

## P1b

- [32개 문형과 가중치](../../doc/tech/persona.md#축과-신호), [실제 지시문 여섯 개](../../doc/tech/persona.md#실제-지시문-예시). 신호 발화는 54개에서 135개로 늘렸다. 원래 두 예시마다 변형 여덟 개를 추가했다. 오너의 항의는 S/N +0.20, T/F +0.48, J/P +0.56이고 가벼운 질문은 E/I +0.62, S/N −0.20, J/P −0.44다.
- [어미 표](../defaults/persona/endings.json)는 대응 17묶음, 과거 한 묶음, 받침에 따라 갈리는 두 묶음, 반말 전용 19개, 높임 해제 23개를 담는다. 중복되는 입력은 높임 해제를 먼저 적용한다. 미해결만 편집기에 보내며 별도 12묶음의 변환과 사실 검사를 모두 통과해야 한다. 검사 실패와 시간 초과 시 이미 검증한 규칙 변환은 유지한다.
- [사투리 28개 치환](../../doc/tech/persona.md#마지막-보정)은 표준어 작성 후 적용한다. 예를 들어 ‘없어요.’는 경상에서 ‘없어예.’, 전라에서 ‘없어요잉.’, 충청에서 ‘없어유.’가 된다. 제주에서는 ‘없습니다.’가 ‘없수다.’가 된다. 강원은 감지만 한다.
- 오너가 직접 넣는 표현은 금지어 검사를 거치고 빈도 조건을 건너뛴다. 홀수 턴에만 한 개씩 후보로 골라, 학습 중 순위가 바뀌어도 연속 추천을 피한다. 자동 학습은 검토된 후보와 반복 형태 안에서만 한다.

## P2

[지시문 세 개](../../doc/tech/persona.md#절친-지시문-예시)는 빈 편지함·오너 주장 반박·누락 사과 상황이다. 아래 세션 출력은 실제 명령 등록부에 가짜 RPC 응답을 연결한 결과다. 터미널 출력은 격리된 임시 허브에서 bin/qwen을 실행한 결과다.

| 입력 | 출력 |
|---|---|
| `/bestie` | 절친 모드 · 끔 · 사용법 · /bestie on &#124; off |
| `/bestie on` 또는 `절친모드 켜줘` | 절친 모드 켰어. 끄려면 /bestie off |
| `/bestie off` 또는 `절친 모드 꺼줘` | 절친 모드를 껐습니다. |
| `qwen persona bestie status` | 절친 모드 · 끔 |
| `qwen persona bestie on` | 절친 모드 · 켬 |
| `qwen persona bestie off` | 절친 모드 · 끔 |
| `qwen persona word list` | 등록한 표현이 없습니다. |

오너 설정은 보호된 persona/bestie.json에 따로 저장한다. 이 파일을 분리해 설정 변경과 학습값 저장이 서로 덮어쓰지 않게 했다. 세션은 기존 PID 검증을 거치며 일반 도구는 RPC와 직접 파일 쓰기 모두 제한된다. 메신저는 구독 오너의 응답만 처리하며 학습 이력에 넣지 않는다. 개인화가 꺼졌을 때에는 절친 상태만 조회한다.

초성 은어 full은 검토된 표현 중 최대 두 개로 정했다. 코드·명령·표·인용·산출물 본문을 제외하고 위험한 작업 확인에는 초성·농담·타박을 쓰지 않는다. 메일 초안 등 본문 작성 요청은 경계가 모호해도 안전하도록 해당 턴의 말투 지시와 보정을 생략한다. 외부 글에 아무 표시가 없으면 출처나 경계를 항상 구별할 수는 없다.

## 변경 파일

| 구분 | 경로 |
|---|---|
| 새 사전 | agent/defaults/persona/{directives,endings}.json |
| 새 모듈 | agent/openclaude/src/local/persona/{register,bestie}.mjs |
| 새 테스트 | agent/tests/persona/{register,bestie}.test.mjs |
| 새 문서 | agent/design/p1b-p2-report.md |
| 설정 | config/{persona.json,profile.json,README.md} |
| 기존 사전 | agent/defaults/persona/{signals,lexicon}.json |
| 기존 개인화 모듈 | agent/openclaude/src/local/persona/{config,directive,session,signals,store,voice}.mjs |
| 기존 검수·명령 연결 | agent/openclaude/src/local/koreanReview.mjs, agent/bin/qwen-local-cli.sh |
| OpenClaude 기반 소스 | agent/openclaude/src/commands/qwenLocal.ts, agent/openclaude/src/utils/processUserInput/processUserInput.ts |
| 터미널과 평가 | agent/tools/persona/{cli,eval,evaluation}.mjs |
| 테스트와 픽스처 | agent/tests/persona/{boundary,evaluation,scorecard,signals,store,voice}.test.mjs, agent/tests/persona/{dialogues,settings,signals}.json |
| 설계 문서 | doc/tech/{persona,model-protocol}.md |
| 번들 | agent/openclaude/dist/cli.mjs, agent/openclaude/dist/cli.mjs.map |

게이트웨이 서버와 세션 등록 유지 테스트, 오버레이 매니페스트는 수정하지 않았다. 기반 파일과 번들 중 Git에서 무시되는 파일도 작업 트리 기준으로 적었다.

## 별도 실모델 검수

실제 게이트웨이가 이미 실행되는 검수 환경에서 저장소 루트 기준으로 실행한다.

```sh
cd agent
PATH=/opt/homebrew/bin:$PATH node tools/persona/eval.mjs
```

P1b 20개는 개인화 끔과 켬을, P2 8개는 같은 성향에서 절친 끔과 켬을 비교한다. 수치·경로와 상태·금지어는 양쪽, 말투 기대값은 켬에 적용한다. 끔의 어미와 문장 수도 표에 표시한다. 검사를 통과하지 못하면 종료 코드 1이다. 이 작업에서는 실모델 평가, 실행 중인 서비스나 실제 메신저와의 통신, 검수자 비공개 발화 40개 검사를 수행하지 않았다. 모델이 처음 작성한 사실과 한국어의 자연스러움은 실모델 검수가 필요하다.
