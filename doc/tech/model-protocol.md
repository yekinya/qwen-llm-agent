# 모델 게이트웨이와 QW 1

CLI 세션은 하나의 유닉스 도메인 스트림 연결을 메인 대화, 하위 에이전트, 요약, 검사에 공유한다. 허브는 별도 연결을 연다. 엔진별 유닉스 소켓에서만 OpenAI 호환 HTTP와 SSE를 쓴다. 공개 HTTP 수신기와 브라우저 모델 화면은 없다. 모델 ID, 별칭, 메모리 모드는 [설정 안내](../../config/README.md)를 참조한다.

## 프레임

정수는 부호 없는 빅엔디언이다. 16바이트 헤더 뒤에 길이만큼의 본문이 온다.

| 오프셋 | 바이트 | 필드 | 규칙 |
|---|---:|---|---|
| 0 | 2 | 매직 | `51 57` 또는 ASCII QW. 다르면 즉시 종료 |
| 2 | 1 | 버전 | 1. 미지원 버전은 오류 후 종료 |
| 3 | 1 | 플래그 | 아래 표 참조 |
| 4 | 4 | 업무코드 | 상위 16비트는 업무군, 하위 16비트는 동작 |
| 8 | 4 | rid | 연결 안에서 클라이언트가 지정한다. 푸시만 0 |
| 12 | 4 | 길이 | 인증 태그를 포함한 바이트 수. 코드별 상한을 넘으면 본문을 읽기 전에 오류 후 종료 |
| 16 | N | 본문 | UTF-8 JSON 객체. 암호화하면 암호문 뒤에 16바이트 인증 태그 |

| 비트 | 의미 |
|---|---|
| 0–1 | 00 요청, 01 응답, 10 푸시, 11 오류 |
| 2 | 압축. 1이면 거부 |
| 3 | 암호화. hello와 welcome만 평문 |
| 4 | 마지막 조각. 단일 프레임도 1 |
| 5–7 | 예약. 모두 0 |

클라이언트에서 오는 응답·푸시·오류와 서버에서 오는 요청은 즉시 연결을 닫는다. 스트림 읽기 경계는 프레임 경계와 무관하다. 분할할 때 각 조각을 따로 인증하고 같은 종류·코드·rid의 평문을 연속해서 합친 뒤 한 번만 JSON으로 해석한다. 조립 상한은 코드별 한도와 4096조각이다. 현재 송신기는 단일 프레임을 보낸다. Python 관리 클라이언트는 단일 프레임 응답을 받는다.

## 영구 업무코드

[원본 코드표](../../agent/model/gateway/codes.json)를 JS와 Python에서 함께 사용한다. 아래의 K와 M은 각각 1024와 1048576바이트다. 오류는 실패한 업무코드와 rid에 종류 11을 붙이고 `{"code":"…","message":"…","retryMs":1000}`처럼 보낸다. retryMs는 선택 사항이다.

| 코드 | 이름 | 종류 | 상한 | 처리 |
|---|---|---|---:|---|
| `0x00010001` | hello / welcome | 요청·응답·오류 | 16K | 평문 입장 |
| `0x00010002` | ping / pong | 요청·응답·오류 | 1K | 생존 확인 |
| `0x00010003` | resume | 요청·응답·오류 | 4K | 이전 연결의 조각 재생 |
| `0x00010004` | auth | 요청·응답·오류 | 4K | 첫 암호화 프레임 |
| `0x00010005` | bye | 요청·응답·오류 | 1K | 정상 종료 |
| `0x00100001` | gen.start | 요청·응답·오류 | 16M | 생성과 accepted |
| `0x00100002` | gen.delta | 응답·오류 | 256K | reasoning, text, tool_call |
| `0x00100003` | gen.end | 응답·오류 | 64K | 종료 사유와 사용량 |
| `0x00100004` | gen.cancel | 요청·응답·오류 | 1K | 본문의 rid를 취소 |
| `0x00200001` | model.status | 요청·응답·푸시·오류 | 64K | 연결과 모델별 상태 |
| `0x00200002` | model.control | 요청·응답·오류 | 16K | 관리자 전용 |
| `0x00200003` | model.props | 요청·응답·오류 | 64K | 동시 처리 수·컨텍스트·사고 설정 |
| `0x00300001` | sub | 요청·응답·오류 | 4K | model.status 구독과 해지 |
| `0x00400001` | persona.state | 요청·응답·오류 | 16K | 등록된 session 전용 [성향 점수카드](persona.md) 조회·갱신과 절친 모드 조회·전환 |

일반 요청과 응답의 코드는 같다. gen.start의 accepted 뒤에만 같은 rid로 별도 코드 gen.delta와 gen.end가 온다. 생성 중 오류는 gen.start로 보낸다. 미등록 코드는 16K 이내에서 `unsupported`로 응답하고 연결을 유지한다. 새 기능은 기존 버전에 새 코드를 추가한다. 모르는 JSON 필드는 무시한다. 의미가 달라지면 새 코드를 배정하고 옛 항목을 삭제하지 않고 `retired: true`로 표시해 `retired` 오류를 반환한다. 코드를 재사용하지 않는다.

## 입장과 신뢰 경계

1. 서버는 macOS의 `getpeereid`와 `getsockopt(SOL_LOCAL, LOCAL_PEERPID)`로 UID와 PID를 조회한다. UID가 다르거나 커널 정보를 얻지 못하면 닫는다.
2. 클라이언트는 `{proto:1,client:{kind,pid,label},cn}`을 보낸다. kind는 session, hub, status, admin이다. pid는 커널값과 같아야 한다. cn과 sn은 각각 무작위 32바이트를 64자리 hex로 표시한다.
3. 서버는 `{conn,server,sn,proof,heartbeatMs,models,resumeKey}`로 응답한다. proof는 HMAC-SHA256(token, ASCII("qw-srv") ∥ cn ∥ sn)의 hex다. 연산에는 cn·sn을 디코딩한 바이트를 사용한다. 클라이언트는 상수 시간 비교로 확인한다.
4. 양쪽은 HKDF-SHA256의 입력 키 재료로 32바이트 token을, salt로 cn ∥ sn을 쓴다. info는 방향에 따라 ASCII `c2s`, `s2c`이며 각각 32바이트를 얻는다.
5. 각 방향의 첫 암호화 카운터는 0이다. ChaCha20-Poly1305의 nonce는 0 네 바이트와 카운터 여덟 바이트다. AAD는 헤더 16바이트 전체다. 방향마다 프레임 하나당 카운터를 1 증가시킨다. 카운터를 따로 전송하지 않으므로 중복·역순·변조는 인증 실패로 닫힌다.
6. 클라이언트는 즉시 암호화한 auth를 보낸다. session은 빈 객체로 키 소유를 증명하며 등록된 PID와 커널의 프로세스 시작 시각이 모두 맞아야 한다. admin·hub·status는 별도 키로 HMAC-SHA256(adminKey, ASCII("qw-" + kind + "-" + 십진 PID) ∥ cn ∥ sn)을 계산해 proof에 hex로 담는다. status와 admin은 생성할 수 없다.

`hub/paths.mjs`의 개인 폴더를 사용한다. macOS 기본 경로는 `~/Library/Application Support/QwenLocal/hub`다. 폴더 소유자와 0700을 확인하고 최초 기동 시 `model.token`, `model.admin`에 각각 무작위 32바이트를 0600으로 저장한다. 게이트웨이 `model.sock`과 엔진별 `svc/*.sock`은 0600이다. 엔진 소켓의 최장 이름을 포함해 103바이트 이상이면 UID와 원래 경로의 SHA-256 앞 24자리로 만든 `/private/tmp/qw-<uid>-<hex>`를 소켓용으로 쓴다. 키 파일은 원래 폴더에 유지한다.

`session-host.py`의 자식은 샌드박스 밖에서 `gateway_client.py register`로 자기 PID만 한 번 등록한 뒤 `execv`로 sandbox-exec를 실행한다. Node 실행기, 선택적 shared-session.py, 최종 OpenClaude도 exec로 교체한다. 관리자 연결은 샌드박스 진입 전에 닫힌다. 게이트웨이는 등록 PID의 시작 시각을 `proc_pidinfo`로 매번 대조하고 종료·재사용된 PID를 정리한다. 등록은 메모리에 있으므로 게이트웨이를 재시작하면 세션을 다시 연다.

`sandbox/model.sb`는 광범위한 허용 규칙 뒤에 적용한다. 세션과 자식은 전송 토큰을 읽을 수 있지만 관리자 키와 엔진 소켓 접근은 금지한다. Bash에서 같은 토큰과 환경을 얻어도 자식 PID로는 session 인증에 실패한다. 이 설계는 임의 웹 출처의 모델 호출과 샌드박스 자식의 직접 모델 호출을 제한한다. root, 샌드박스 밖의 동일 계정 악성 프로그램, 신뢰하는 실행기·번들 자체의 변조, 세션 프로세스 내부의 임의 코드 실행은 보호 범위를 벗어난다. 엔진 자체에는 QW 인증이 없으므로 보호 폴더와 Seatbelt 규칙이 필요하다.

### 허브 소켓의 별도 전환

기존 hub.sock은 앱, CLI, MCP 프록시와 훅 프로세스도 사용한다. 세션 PID 목록만 적용하면 정상 호출이 끊긴다. 현재 hub.sock에는 이 PID 검사를 적용하지 않았다. 전환할 때 허브가 실행기와 앱 감독자에게만 등록 권한을 주고, 감독자가 기동한 프로세스의 PID·시작 시각과 허용 작업을 묶어 등록한다. 샌드박스 내부의 MCP 프록시와 훅은 세션이 연 제한된 전용 채널을 사용한다. 허브에서 커널 PID·UID와 작업 범위를 검사한 뒤 직접 hub.sock 접근을 일괄 차단한다. 정상 앱 호출, 허브 작업과 임의 Bash의 거부를 함께 검수해야 한다.

## 생성, 전환과 복구

- gen.start는 OpenAI 채팅 필드에 model, effort, role(main·subagent·helper·hub)을 더한다. ID 또는 별칭에 일치하지 않으면 기본 모델로 보내고 모르는 값은 warning에 표시한다. accepted에는 실제 model, loaded, queue가 있다. queue는 즉시 실행 가능하면 0, 대기 순번은 1부터 시작한다.
- 게이트웨이가 대상 모델의 사고 설정을 적용한다. gen.delta는 `{kind,value,seq}`이며 rid별로 seq가 1부터 증가한다. 도구 호출은 index를 유지한다. gen.end의 stop은 종료 사유이며 usage에는 prompt, cached, completion, tps, ttftMs가 있다. 로그에 원문, 엔진 표준 출력·오류와 HTTP 오류 본문을 복사하지 않는다.
- sub의 `subscribe`가 true면 상태 변경을 받고 false면 해지한다. 상태는 loading, ready, sleeping, stopped, error다. progress는 기동 시작 0, 준비 완료 100을 나타낸다. sleeping은 엔진 유휴 설정과 마지막 처리 시각으로 추정한다.
- model.control의 action은 load, stop, default, register, rotate-key, shutdown이다. 기본 모델을 바꿀 때 관리 명령이 설정을 원자적으로 교체하고 default 요청을 보낸다. 진행 중인 작업이 있거나 기동에 실패하면 설정을 복원한다.
- 공존 요청이 들어오면 새 기본 요청을 대기시키고 진행 중인 기본 요청이 끝나기를 기다린다. 기본 모델을 공존 설정으로 재기동한 뒤 추가 모델을 적재한다. 유휴 300초 뒤 추가 모델을 내리고 기본 모델이 쉴 때 단독 설정을 복원한다. 공존 실패 시 오류를 기록하고 기본 모델을 내린 뒤 요청 모델만 단독 설정으로 실행한다. 엔진 비정상 종료는 진행 중 요청을 실패시키며 다음 요청에서 다시 적재한다.
- 클라이언트가 기본 10초마다 ping을 보낸다. 서버는 30초 동안 완전한 프레임을 받지 못하거나 연결이 닫히면 대기 요청과 엔진 HTTP 요청을 취소한다. 재접속 시 새 hello와 auth 후 `{"conn":"…","resumeKey":"…","last":{"7":2}}`처럼 보낸다. 같은 PID와 시작 시각을 검사하고 남은 조각과 종료 결과만 한 번 재생한다. 연결별 최대 1024개 레코드와 4MiB 중 먼저 도달한 한도를 적용하고, 종료된 연결은 최대 32개를 30초간 보존한다. 누락된 seq는 오류로 처리한다. 중단된 생성을 자동으로 다시 시작하지 않는다.

## 바이트 예시

[공유 벡터](../../agent/tests/fixtures/model-protocol.json)의 token은 00부터 1f까지, cn은 20을 32번, sn은 40을 32번 나열한 바이트열이다. 아래는 각자 독립된 벡터다. 모두 해당 방향의 카운터가 0인 경우이며 실제 연결에서는 auth 이후 카운터를 초기화하지 않는다.

### gen.cancel · rid 9

`{"rid":7}`

```text
51570118001000040000000900000019
a92953dfeb1550f47e73df1da12480eb2b93d223208b20681c
```

### gen.end · rid 7

`{"stop":"stop","usage":{"prompt":5,"cached":2,"completion":4,"tps":77,"ttftMs":40}}`

```text
51570119001000030000000700000063
501103fbe0428fba1c102e8aa1ba34634025ea7dd1119b094990a05c53b2cf1122f0db901f7e9b1d97f9284e764af041d21f729f2212f9fb00c5f06fc1098166ad237df46f4a2fdf35134f8124e9a5fc8bcff7a2befb6473d05cad3933021f3481ba8d
```

### model.status · rid 0

`{"model":"qwen4","status":"ready","progress":100}`

```text
5157011a002000010000000000000041
50111de0eb57c1a204412b92b4f62c631974f86ed547d40149daf0415ba3df4a3ae9d5c20e709f0797ee79567e57e212c05f4c02ca2ef542c4a5219f8137588896
```

## 버전, 키 교체와 검수

보안 패치에서는 버전을 올리고 토큰을 반드시 교체한다. 작업이 끝나면 기존 버전으로 `qwen model rotate-key`를 실행해 기존 연결과 재생 기록을 폐기한다. `./run.sh stop` 후 서버·클라이언트와 번들을 함께 업데이트하고 새 버전의 벡터로 양쪽을 검증한다. 구버전 연결을 거부하는지 확인한다. 단순 키 교체는 버전을 바꾸지 않아도 된다.

실제 Mac에서 먼저 `agent/native/build.sh`, `(cd agent/openclaude && ../bin/bun run scripts/build.ts)`를 실행한다. `(cd agent && node --test tests/model/*.test.mjs)`와 `(cd agent && python3 -IB -m unittest discover -s tests/model -p 'test_*.py')`는 임시 경로와 가짜 엔진으로 확인한다. 파일 소켓과 sandbox-exec 테스트의 건너뜀 여부를 확인한다.

이전 TCP 서비스의 종료를 확인한 뒤 `qwen`을 열고 별도 터미널에서 `qwen model status`, `lsof -nP -U | grep -E 'model[.]sock|/svc/.*[.]sock'`, `ps -axo pid,ppid,comm`으로 상태를 확인한다. 작업 중인 세션이 없을 때만 기본 모델 전환·키 교체·종료를 시험한다.
