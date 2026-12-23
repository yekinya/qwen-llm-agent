# 오너 설정

**모델은 [models.json](models.json)에서 선택합니다.** 모두 UTF-8 JSON입니다. 오너 터미널이나 편집기에서 수정하세요.

| 파일 | 주요 키와 적용 범위 |
|---|---|
| [models.json](models.json) | `default`는 `models`에 등록한 ID입니다. 각 모델의 `connector`에서 엔진·소켓 이름·엔진 내부 별칭을, `files`에서 저장소의 `models/` 기준 파일 경로를 정합니다. `memory.solo`와 `memory.coresident`는 컨텍스트·동시 요청 수·기동 옵션, `reasoning`은 사고 강도와 전달 방식을 정합니다. |
| [persona.json](persona.json) | [오너 말투](../doc/tech/persona.md)의 강도, 이력 학습, 사투리, 어휘, 보정 한도를 정합니다. |
| [profile.json](profile.json) | 새 작업 폴더에 적용할 언어(`language`), 추가 지시문(`systemPrompt`), 플러그인 목록(`plugins`), 문구와 명령의 연결(`routes`)을 정합니다. |
| [settings.json](settings.json) | 새 작업 폴더의 `permissions`에서 허용(`allow`), 매번 확인(`ask`), 거부(`deny`)할 규칙을 정합니다. |

## 모델 바꾸기

`models.json`의 `"default"` 값을 `"muse-glimmer"` 또는 `"qwen4"`처럼 등록된 ID로 바꾸고 저장합니다. 터미널에서는 `qwen model <ID>`로 전환할 수도 있습니다. 예를 들어 `qwen model muse-glimmer`는 기본 모델을 선택하고 실행 중인 서버의 전환도 처리합니다. `qwen model status`로 기본 모델과 실행 상태를 확인합니다.

## 모델 끄기

모델 항목에 `"enabled": false`를 넣으면 그 모델은 쓰이지 않습니다. 게이트웨이는 엔진을 띄우지 않고, 그 모델이나 별칭으로 온 요청은 기본 모델이 처리하며 응답에 `disabled model` 경고를 담습니다. `--runtime`으로 지정하거나 `qwen model <ID>`로 기본 모델로 고르는 것은 거부됩니다. 꺼진 모델은 기본 모델이 될 수 없습니다. 다시 쓰려면 값을 `true`로 바꾸거나 줄을 지웁니다. 최적 설정값은 그대로 남아 있습니다.

저장소 루트에서 다음 명령으로 서버를 시작하지 않고 설정과 실행 인자를 점검합니다. 테스트에서만 다른 파일을 읽으려면 `QWEN4_MODELS_FILE`에 그 경로를 지정합니다.

```sh
python3 -I agent/model/model_config.py serve-args | tr '\0' '\n'
```

## 게이트웨이와 메모리

- 기본 ID는 `qwen4`입니다. `active`는 이전 키를 읽을 때만 인식합니다. 라우팅용 `aliases`는 모든 ID와 다른 모델의 별칭까지 포함해 중복될 수 없습니다. `connector.socket`은 영숫자·하이픈·밑줄 1~32자에 `.sock`을 붙입니다. 주소·포트와 절대 경로는 허용하지 않습니다.
- `gateway`의 기본값은 `heartbeatMs=10000`, `timeoutMs=30000`, `resumeSec=30`, `maxBufferedDeltas=1024`입니다. 타임아웃은 하트비트보다 길어야 합니다.
- 평소 `memory.solo`로 실행합니다. 공존할 때 Splash는 30G·262144·동시 2건, Glimmer는 통합 KV·131072·동시 2건을 사용합니다. `idleReleaseSeconds=300`은 추가 모델을 내리는 기준입니다. `fallback="swap"`이면 공존 실패 후 한 모델씩 실행합니다.
- 엔진 인자는 다음 적재 때 다시 읽습니다. 실행 중 기본 모델 변경은 `qwen model <ID>`를 사용하세요. 게이트웨이 자체 설정과 모델 목록 변경은 재기동 후 적용합니다. [전송 규약](../doc/tech/model-protocol.md)

## 기존 작업 폴더

처음 사용할 때 프로필은 `.agent/cli/profile.json`으로, 권한 설정은 `.agent/cli/config/settings.json`으로 복사됩니다. 이미 있는 파일은 유지됩니다. 특정 작업 폴더만 바꾸려면 그 폴더의 복사본을 수정하고 새 세션을 여세요.

## 오너 말투 바꾸기

오너 터미널에서 `qwen persona status`로 확인하고 `qwen persona on` 또는 `qwen persona off`로 전환합니다. `qwen persona pin INTP`는 기본 축을 고정하고 `qwen persona unpin`은 해제합니다. `qwen persona reset`은 설정을 유지하고 학습값, 작업별 점수와 보정 통계를 초기화합니다.

| 키 | 기본값과 의미 |
|---|---|
| `enabled`, `strength` | 기본 `true`, `1`입니다. 강도는 0~1입니다. 끄거나 0으로 정하면 성향 학습과 반영을 건너뜁니다. 절친 모드는 따로 동작합니다. |
| `pin`, `learn` | 기본 `null`, `true`입니다. 유형은 E/I, S/N, T/F, J/P에서 차례대로 한 글자씩 고릅니다. 고정 중에는 기본 이력이 바뀌지 않습니다. 학습을 끄면 새 작업 점수는 메모리에만 남고 호출 횟수와 시간은 집계됩니다. |
| `dialect`, `lexicon`, `allowBanmal` | 사투리 상한은 `off`, `light`(기본), `full`입니다. 어휘 혼합은 기본 `true`, 반말 허용은 기본 `false`입니다. |
| `expressions` | 기본 `[]`입니다. 직접 넣은 표현은 사용 횟수와 무관하게 후보가 됩니다. 한글·자음과 단어 사이 공백을 포함해 각 12자 이내, 최대 40개이며 금지어는 거부합니다. |
| `bestie.allowed` | 기본 `true`입니다. `false`이면 명령을 거부하고 저장된 상태와 무관하게 절친 모드를 끕니다. |
| `bestie.slang` | `off`는 초성 은어를 빼고 `light`(기본)는 최대 한 개, `full`은 최대 두 개까지 허용합니다. 경고와 권한·삭제 확인에는 쓰지 않습니다. |
| `dynamics.increments`, `cap` | 연속 강화 폭은 `[0.2, 0.15]`입니다. 마지막 폭을 반복하며 상한은 기본 1.5, 범위 1~1.5입니다. |
| `dynamics.relaxAfter`, `relaxTurns`, `decay` | 기본 3턴 반복 후 2턴 완화합니다. 3~4턴, 1~2턴으로 바꿀 수 있습니다. 편차와 초과 강도의 잔존 비율은 기본 0.5입니다. |
| `dynamics.dominance`, `variation` | 우세 신호의 최소 절댓값은 0.35입니다. 변주 폭은 0~0.08, 기본 0.08입니다. |
| `dynamics.historyRate`, `confidenceSamples` | 작업 평균 반영률은 0.08이며 신뢰도가 절반이 되는 표본 수는 12개입니다. |
| `dynamics.baselineWeight`, `threadWeight`, `turnWeight` | 기본·작업 편차·발화의 가중치는 각각 0.55, 0.30, 0.60입니다. |
| `voice.maxLines`, `timeoutMs`, `threshold` | 편집기 기본 12문장(1~48), 8,000ms(1~30,000), 어긋남 기준 0.55(0~1)입니다. |

세션에서 `/bestie on`, `/bestie off`, `/bestie`를 사용합니다. 터미널에서는 `qwen persona bestie on|off|status`로 바꿉니다. 켬·끔은 오너 개인 저장소에서 관리하며 새 세션과 구독 메신저 응답에도 이어집니다. 절친 모드 동안에는 반말을 사용하고 사투리 치환을 생략합니다.

직접 등록하려면 `qwen persona word add 오키`, 조회는 `qwen persona word list`, 삭제는 `qwen persona word remove 오키`를 사용합니다. 등록한 값은 이 폴더의 설정에 평문으로 저장됩니다.

모든 키를 유지하고 값을 수정하세요. 알 수 없는 키나 잘못된 형식은 `status`에서 오류로 표시합니다. 잘못된 설정으로 대화가 중단되지 않도록 해당 턴은 기존 한국어 검수만 실행합니다.
