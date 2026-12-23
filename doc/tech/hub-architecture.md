# 허브 아키텍처와 플러그인 규약

모든 업무의 주도권은 **qwen**에 있다. 여기서 qwen은 오너와 대화하는 CLI 메인 스레드와 상주 허브 서비스를 함께 가리킨다. 메일·연락처·캘린더·문서·디스크 같은 플러그인 앱은 qwen이 부르는 **바퀴살(spoke)**이다. 앱 창은 오너가 원할 때 보는 보조 화면이다. 창이 닫혀 있어도 qwen이 동기화·색인·배치 작업을 계속하고, 알맞은 때에 오너에게 보고한다.

```mermaid
flowchart TB
    O["오너"] <--> M["qwen 메인 스레드<br/>CLI · 메신저 · 앱 채팅 창"]
    M <-->|"허브 MCP"| H["qwen 허브 서비스<br/>상시 스케줄러 · 변경 수신 · 색인 · 보고"]
    H <-->|"MCP"| MA["메일 엔진"]
    H <-->|"MCP"| CO["연락처 엔진"]
    H <-->|"MCP"| CA["캘린더 엔진"]
    H <-->|"MCP"| DO["문서 엔진"]
    H <-->|"MCP"| DI["디스크 · 기타"]
    MA -.-> MW["메일 창"]
    CO -.-> CW["연락처 창"]
    CA -.-> KW["캘린더 창"]
    DO -.-> DW["문서 창"]
    H <--> Q["모델 게이트웨이 · model.sock"]
    M <--> Q
```

허브는 `kind=hub`로 [게이트웨이](model-protocol.md)에 연결해 `model.status`로 유휴 슬롯을 확인한다. CLI는 하나의 세션 연결에서 요청번호로 스트림을 구분한다. [하네스 설정](harness.md#관리-모델-설정)

## 규약

| 번호 | 규약 | 위반 예 |
|---|---|---|
| R1 주도권 | 작업을 시작하는 타이머·스케줄은 허브만 가진다. 앱은 동기화·감시를 **능력**으로 제공하고 허브가 오너 설정에 따라 호출한다. 실시간 감시(IMAP IDLE 등)는 허브가 임대(lease)를 주고 갱신하는 동안만 유지한다. | 앱 실행 시 자체 주기 동기화 시작, 동기화 버튼에만 의존 |
| R2 지능 | 모델 호출과 에이전트 루프는 qwen만 한다. 앱 안의 AI 패널은 qwen 메인 스레드와 대화하는 얇은 창구이며, qwen이 앱의 MCP 도구로 작업한다. | 앱이 추론 서버를 직접 호출, 앱 안의 도구 루프 |
| R3 계약 | 앱마다 MCP 서버 하나를 제공한다. 도구, 리소스, 변경 피드(`changes`·커서·알림)를 둔다. 허브와 앱은 이 계약으로만 통신한다. | 실행 인자로 의도 전달, 허브가 앱 DB를 직접 읽음 |
| R4 격리 | 앱은 자기 데이터 저장소만 가진다. 다른 앱의 모듈 import, 테이블 접근, 프로세스 실행을 하지 않는다. 앱 사이의 흐름(초대→일정, 주소→연락처, 첨부→문서)은 허브 워크플로가 이벤트를 받아 상대 앱의 MCP 도구를 부른다. | 메일 코드가 `ab_contacts`에 INSERT, 메일이 문서 CLI 실행 |
| R5 인지 | 앱은 받은·읽은·보낸·보내려던(작성 중) 변화를 모두 변경 피드로 낸다. 허브는 앱 공통 색인(메타데이터·파생 사실)을 자기 암호화 저장소에 실시간으로 유지하고, 원문은 필요할 때 MCP로 가져온다. | 결과가 앱 창에만 남음 |
| R6 보고 | 언제 무엇을 오너에게 알릴지는 허브가 정한다(알림함·아침 브리핑·메신저). | 앱이 자체 알림 정책으로 판단 |
| R7 승인 | 변경 도구는 MCP 도구 주석으로 위험도를 밝히고, 허브의 오너 승인 정책을 거친다. 메일 발송은 오너가 확인한다. | 앱이 자체 확인 창만으로 실행 |
| R8 창 | 창은 선택이다. 엔진은 창 없이(헤드리스) 허브 임대로 동작한다. 창은 엔진 상태를 보여 주고 오너 조작을 엔진에 전달할 뿐이다. | 창을 열어야 엔진이 시작 |
| R9 로컬 우선 | 일정·연락처·메일 요청은 허브의 로컬 앱(캘린더·연락처·메일 스포크)이 먼저 처리한다. 외부 서비스(구글 웹, `qwen google`, `/life`의 구글 소스, 다른 사이트나 커넥터)는 오너가 그 서비스를 지정했거나 로컬 앱에 기능이나 자료가 없을 때만 쓰고, 넘어간 이유를 오너에게 밝힌다. 시스템 지침(`agent/core/launch.mjs`), 지침 선택(`agent/defaults/manuals/index.mjs`), 각 앱 스킬이 같은 규칙을 따른다. | “일정 확인”에 구글 캘린더 웹부터 열기, 로컬 연락처를 두고 구글 연락처 조회 |
| R10 모델 접근 | 모델 접근은 게이트웨이 소켓으로만. 앱은 모델에 직접 접근하지 않고 허브를 거친다. | 앱에서 엔진 소켓으로 직접 생성 요청 |

외부 벤더·오픈소스로 들여온 플러그인도 같은 규약을 따른다. 원본을 고치지 않는 벤더는 감싸는 어댑터가 MCP 서버를 맡는다.

## 앱 MCP 계약 v1 (`qwen-spoke/1`)

**연결**

- 앱마다 `agent/plugins/<id>/`에 `.claude-plugin/plugin.json`과 `hub.json`을 둔다. `hub.json`에 앱 식별자, 계약과 stdio MCP 서버 하나를 선언한다. 허브가 `command`, `args`, `env` 값의 `${CLAUDE_PLUGIN_ROOT}`를 앱 플러그인 폴더로 치환한다.

  ```json
  {
    "id": "mail",
    "contract": "qwen-spoke/1",
    "server": {"command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/mcp/server.mjs"], "env": {}}
  }
  ```

- 바퀴살 서버는 허브 서비스만 띄운다. 앱 플러그인은 `.mcp.json`을 두지 않는다. CLI는 `--plugin-dir`로 앱 스킬과 훅을 읽고, 앱 호출은 헤드리스 작업을 포함해 허브 MCP로만 보낸다.
- `plugins/hub/.mcp.json`의 `hub`는 허브 자체 도구, `spokes`는 연결된 앱의 도구를 제공한다. 프록시는 원래 설명·입력 스키마·주석·`_meta`를 보존하고 `<app>__<tool>`로 도구 이름을 구분한다. CLI에서 메일 읽기는 `mcp__plugin_hub_spokes__mail__messages_read`다. 목록이 바뀌면 `notifications/tools/list_changed`로 알린다.
- CLI 권한 훅은 `owner`, `owner-each`, `session` 도구를 오너에게 묻는다. `owner-each`는 매번 확인한다. 승인 후 프록시가 허브 소켓에 `spoke_call`을 보낼 때만 `approved`를 참으로 설정한다. 허브는 현행 주석으로 다시 검사한다. 배치 작업에서는 승인 도구를 거부한다. 앱 패널에서는 아래 문서 세션 예외만 허용한다. 패널은 버튼으로 변경을 제안할 수 있다.
- 격리 테스트에서는 허브에 `QWEN_SPOKE_PROFILE=test`와 별도 `QWEN_HUB_HOME`을 함께 설정한다. 허브는 테스트 프로필을 각 앱 서버에 전달하고, 별도 폴더 설정이 없으면 색인을 열기 전에 중단한다. CLI는 현재 사용자 소유의 권한 0700 디렉터리 절대 경로만 `QWEN_HUB_HOME`으로 전달한다.
- GUI 엔진(예: Tauri 앱)과 stdio 서버 사이의 통로는 앱 내부 구현이다. 앱 데이터 폴더의 Unix 소켓, 권한 0600이며 허브는 이 통로를 모른다. 엔진이 꺼져 있으면 stdio 서버가 창 없이(`--hidden`) 띄운다.

**공통 도구** (모든 앱 필수)

| 도구 | 역할 |
|---|---|
| `spoke_info` | id, 계약 버전, 능력 목록(`sync`, `watch`, `changes`, `window`), 설정 스키마(JSON Schema) |
| `spoke_health` | 엔진 상태, 계정·연결 오류, 마지막 동기화 |
| `settings_get` · `settings_set` | 앱 설정. 동기화 주기 등 스케줄 관련 값은 허브가 읽어 자기 스케줄에 반영한다. |
| `sync_run({scope?})` | 1회 동기화. 작업 id를 돌려주고, 진행·완료는 변경 피드로 알린다. |
| `watch_start({lease_seconds})` · `watch_renew({id})` · `watch_stop({id})` | 실시간 감시. 임대가 끝나면 앱이 감시를 스스로 멈춘다. |
| `changes_list({cursor?, limit?})` | 순번(`seq`)이 증가하는 변경 목록과 다음 커서. 커서는 재시작 후에도 유효하다. |
| `window_show({view?, id?})` | 앱 창을 특정 화면으로 연다(보조 화면). |

**알림**

- 앱은 리소스 `spoke://<id>/changes`를 제공하고, 새 변경이 생기면 `notifications/resources/updated`를 보낸다.
- 허브는 이 리소스를 구독하고 `changes_list`로 커서 이후를 가져온다. 알림을 놓쳐도 커서로 복구한다.

**변경 항목 형식**

```json
{"seq": 1042, "at": "2026-12-19T23:40:00+09:00", "kind": "mail.received",
 "ref": "mail:acc1:INBOX:5531", "account": "acc1",
 "fields": {"from": "…", "subject": "…", "thread": "…", "has_attachment": true}}
```

`fields`에는 색인에 필요한 메타데이터와 짧은 미리보기만 넣는다. 원문은 도메인 도구로 가져온다.

**도구 주석**

- MCP 표준 `readOnlyHint` · `destructiveHint` · `idempotentHint`를 쓴다.
- 추가로 `_meta["qwen/approval"]`에 `none` · `owner` · `owner-each` · `session` 중 하나를 넣는다. 허브와 CLI 권한 훅은 이 값을 지켜 오너 승인을 받는다.
- `session`은 문서 작업 사본의 적용과 새 버전 저장에 사용한다. 허브가 `documents`에서 온 오너 대화에서 이번 요청의 `document_session_open`으로 받은 `session_id`를 확인한 경우에만 추가 승인 없이 실행한다. 다른 패널은 실행할 수 없다. 일반 CLI에서는 `owner`와 같다.
- `_meta["qwen/sensitive"]: true`인 결과는 개인정보 계층을 거쳐 모델에 들어간다.

**앱 창에서 qwen에게 묻기 (능력 `assistant`)**

앱 창의 AI 패널은 qwen 메인과 대화하는 창구다. 호출 방향은 항상 허브 → 앱이다.

1. 오너가 패널에 입력하면 앱은 변경 피드에 `assistant.request`를 기록한다. 필드는 `request_id`, `conversation_id`, `text`, `context`(현재 선택한 ref 목록, 화면 이름)다.
2. 허브는 알림을 받아 qwen 메인 작업을 연다. 같은 `conversation_id`는 같은 세션을 이어 간다.
3. qwen 메인은 허브가 대화별로 제공하는 읽기 도구와 해당 문서 세션의 도구로 처리한다.
4. 허브가 앱의 `assistant_reply({request_id, delta?, status?, done?, actions?, error?})`를 불러 답을 흘려 보낸다.
5. 문서 세션의 허용된 작업 외에 변경이 필요하면 직접 실행하지 않는다. `actions`(도구 이름, 인자, 버튼 문구)로 제안하고, 오너가 앱 창에서 버튼을 누르면 앱이 실행한다(오너 직접 조작, R8).
6. 오너가 중지하면 앱은 `assistant.cancel`을 기록하고, 허브는 해당 작업을 멈춘다.

**앱 사이 흐름 (허브 워크플로)**

| 계기(피드) | 허브가 부르는 도구 | 예 |
|---|---|---|
| `mail.received`, `mail.sent` 주소 | 연락처 `harvest_addresses` | 주고받은 주소를 연락처의 "메일에서 수집" 그룹으로 |
| 연락처 `contact.*` | 메일 `directory_sync`, 캘린더 `birthdays_sync` | 보낸 사람 카드·주소 자동 완성용 사본, 생일 캘린더 |
| `mail.invite`(ICS 원문 포함) | 캘린더 `events_import_ics` → 결과 ref를 메일 `invite_status_set`으로 | 초대 수락·일정 연결 |
| `intent.request`(`target`, `action`, `args`) | 대상 앱의 공개 도구(`compose_open`, `window_show`, `document_open` 등, 승인 `none`인 것만) | 연락처 창의 "메일 보내기", 캘린더의 "관련 메일 보기", 메일 첨부의 문서 보기 |
| 캘린더 `alarm.due` 또는 `alarms_list` 조회 | life 알림 | 알림 시각 판단과 보고는 허브가 한다 |

각 앱은 다른 앱의 데이터를 자기 저장소에 **사본**으로만 갖는다. 사본은 허브가 넣어 준 것이며 원본 수정은 원본 앱 도구로만 한다.

**금지**

- 앱 자체 주기 작업
- 모델 호출
- 다른 앱 접근
- 허브 저장소 접근
- 실행 인자로 업무 지시 받기. 창 열기는 허브가 승인 없는 표시 도구(`window_show`, `compose_open`, `document_open`)로 요청한다.

## 메일 업무 예

"메일 전체 검토해서 브릭스톤 관련 메일을 요약정리해줘"를 받으면 다음 순서로 처리한다.

1. qwen 메인이 `PlanWork`로 계획을 세운다.
2. 허브 프록시의 `mail__messages_search`(모든 계정·메일상자, 표기 변형)로 후보를 모은다.
3. 본문이 없는 후보는 `mail__bodies_fetch`로 받는다.
4. 하위 에이전트가 묶음별로 관련성 판정과 요약을 한다.
5. 메인이 근거를 붙인 보고서를 만든다.
6. 앱 창은 결과 메일을 보여 줄 때만 쓴다.

허브는 평소 메일의 `changes`를 받아 색인해 두므로, 후보 수집은 색인부터 시작할 수 있다.

## 구현 위치

`qwen life status`로 개인 서비스를 시작한다. [life 서비스](../../agent/life/service.py)가 [허브](../../agent/hub/hub.mjs)를 함께 띄운다. 허브가 죽으면 1초부터 최대 5분까지 간격을 두 배씩 늘려 다시 시작한다. `qwen life stop`은 둘을 함께 종료한다. 앱 창이나 대화 세션을 닫아도 서비스는 계속 동작한다. 서비스가 멈추면 마지막으로 갱신한 임대가 만료될 때 앱 감시도 끝난다.

| 위치 | 역할 |
|---|---|
| [바퀴살 연결](../../agent/hub/spoke.mjs) | `agent/plugins/<id>/`의 `.claude-plugin/plugin.json`과 `hub.json`을 함께 확인한다. [메일 예](../../agent/plugins/mail/hub.json)처럼 계약을 선언한다. 기동 때 한 번 동기화하고 앱 설정과 오너 정책에 따라 반복한다. 감시 임대는 30분이며 만료 5분 전에 갱신한다. |
| [변경 색인](../../agent/hub/index.mjs) | 리소스 알림과 1분 간격의 조회로 누락을 복구한다. 한 묶음과 다음 커서를 함께 저장한다. 바퀴살이 초기화를 요청하면 해당 앱만 처음부터 받는다. 최신 항목은 FTS5로 검색하며 활동은 90일간 보관한다. |
| [허브 MCP](../../agent/hub/mcp.mjs) · [플러그인](../../agent/plugins/hub/skills/hub/SKILL.md) | 메인은 `hub_activity`, `hub_search`로 후보를 찾는다. 원문 조회와 오너가 승인한 변경은 [허브 프록시](../../agent/hub/proxy.mjs)를 거친다. |
| [앱 패널 대화](../../agent/hub/assistant.mjs) · [작업 정의](../../agent/hub/jobs/assistant.json) | 허브가 `assistant.request`를 대화별 qwen 메인 세션에 전달하고 `assistant_reply`로 답을 흘려보낸다. 문서 세션 외의 변경은 `propose_action`으로 제안하고 오너가 앱에서 실행한다. |
| [모델 보기](../../agent/hub/pseudonym.mjs) · [날짜](../../agent/hub/dates.mjs) | 모델에게 가는 바퀴살·색인 결과의 이메일 주소를 세션별 토큰(`u<8자리>@도메인`)으로 바꾸고, 도구 인자의 토큰은 원래 주소로 되돌린다. 날짜 필드(`date`, `at`, `start`, `end`, `due`, `*_at`)의 숫자 시각과 UTC 문자열은 `2026-12-12T12:49:26+09:00`처럼 현지 시각으로 바꾼다. 숫자 그대로 주었을 때 모델이 12월 12일 메일을 19일로 보고한 실측이 있다. |
| [앱 사이 흐름](../../agent/hub/flows.mjs) | 메일 주소를 연락처로 수집하고, 연락처 사본을 메일·캘린더에 넣고, 초대를 일정으로 옮기고, 창 이동 요청을 대상 앱에 전달한다. 캘린더 `alarms_list`로 48시간 안의 알림을 허브가 예약해 보고한다. 기존 메일 DB의 연락처·일정은 오너가 `qwen hub migrate contacts\|calendar`로 한 번 이전한다. |
| [연락처](../../agent/plugins/contacts/hub.json) · [캘린더](../../agent/plugins/calendar/hub.json) · [공용 서버](../../agent/hub/spoke-server.mjs) | 메일과 같은 소스에서 앱별로 빌드한 독립 번들(`com.qwen.localcontacts`, `com.qwen.localcalendar`)이다. 각자 SQLCipher DB, 키체인 항목, 엔진 소켓, MCP 서버를 갖는다. |
| [문서](../../agent/plugins/documents/hub.json) · [Node MCP 서버](../../agent/plugins/documents/mcp/server.mjs) | 하네스가 세션 시작 때 허브로 알린 프로젝트의 스레드 등록과 쓰기 권한을 확인한다. 임대 중 라이브러리를 감시해 생성·저장·열기 메타데이터만 전달한다. 회상은 `documents_list`, 본문은 `document_read`로 조회한다. 메일 첨부는 `document_open`으로 표시하며, 문서 앱이 꺼져 있으면 메일이 요청 ID로 미리보기를 찾아 기본 앱으로 연다. |
| [문서 편집 세션](../../agent/plugins/documents/mcp/sessions.mjs) · [형식별 실행](../../agent/plugins/documents/mcp/session.mjs) · [창 연결](../../agent/plugins/documents/mcp/panel.mjs) | 문서 창과 터미널은 변경 피드로 요청·취소를 알린다. 허브가 대화별 qwen을 실행하고 세션 ID를 확인한다. 바퀴살은 창 브리지 또는 엔진 사본에 연산을 적용한다. 화면은 MCP 이미지로, 저장 결과는 새 버전으로 돌려준다. |
| [메일 분류](../../agent/hub/jobs/mail-triage.json) · [실행기](../../agent/hub/jobs.mjs) | 새로 받은 메일이 있으면 오너 활동과 추론 슬롯을 확인한다. 최소 15분 간격으로 한 번에 한 작업만 `.agent-local/hub/jobs/<작업ID>/`에서 `agent/bin/qwen -p --verbose --output-format stream-json`으로 실행한다. 활동 ID를 대조한 뒤 판단과 이유를 암호화 색인에 기록한다. |
| [보고](../../agent/hub/reports.mjs) · [정책](../../agent/hub/policy.mjs) | 설치 폴더인 `qwen4/`의 life 알림함과 아침 시각·시간대를 사용한다. 기본 즉시 알림은 VIP, 답장 필요, 24시간 이내 마감이다. 조용한 시간(22시부터 다음 날 7시까지)에는 보류하고 나머지는 아침에 묶는다. OS와 메신저에는 일반 문구만 보낸다. 메신저는 오너가 켠 경우 해당 프로젝트의 승인된 구독에만 전달한다. |

허브 폴더는 macOS에서 `~/Library/Application Support/QwenLocal/hub/`, Linux에서 `~/.local/share/qwen-local/hub/`다. `index.db`는 SQLCipher로 암호화한다. 키는 Mac 키체인의 `QwenLocal.Hub` 서비스, `index-v1` 계정에 둔다. Linux는 `secret-tool`을 쓰며 도구가 없으면 사용자 전용 키 파일을 쓰고 상태에 경고를 표시한다. 오너 설정 `policy.json`과 통신 소켓 `hub.sock`은 권한 0600이다. 테스트는 `QWEN_HUB_HOME`으로 임시 폴더와 별도 키 파일을 사용한다.

- `qwen hub status`로 연결과 임대, 마지막 동기화 요청과 오류를 확인한다. `qwen hub activity`는 시간대·앱·종류별 건수를 표시한다.
- `qwen hub policy`로 설정을 확인한다. 메인에서 오너 승인 후 `hub_policy_set`으로 필요한 항목만 바꾼다. 예를 들어 `{"policy":{"spokes":{"mail":{"enabled":true,"sync_interval_seconds":300}},"report":{"messenger":false}}}`는 메일을 5분마다 확인한다. 주기를 `null`로 바꾸면 앱 설정을 따른다. `enabled`를 `false`로 바꾸면 해당 바퀴살 호출과 임대 갱신을 멈춘다.
- `qwen hub jobs`로 배치 상태를 보고 `qwen hub run mail-triage`로 새 메일 분류를 예약한다. 보고 내용은 `qwen4/`에서 `qwen life inbox`로 확인한다.

## 검수 항목

Claude는 플러그인·허브 변경을 검수할 때마다 다음을 확인한다.

1. 메인 오케스트레이션 흐름(메인 → `PlanWork` → 스케줄러 → 하위 에이전트 → 보고)을 우회하거나 훼손하지 않는가.
2. 각 앱이 다른 앱의 관심사를 침범하지 않는가. import 그래프, DB 접근, 프로세스 실행을 기준으로 본다.
3. 앱↔qwen, qwen↔Codex·Claude, 앱↔qwen↔앱이 MCP 계약으로만 통신하는가.
4. 방사형 구조의 중심에 qwen이 있는가. 스케줄·모델 호출·승인·보고의 위치를 기준으로 본다.

## 현재 위반과 전환 단계 (2026-12-19 감사)

| 순위 | 위반 | 전환 단계 |
|---|---|---|
| 1 | 메일 앱의 AI 도구 루프와 40401 직접 호출(`suite/mail/ai/chat.ts`, `src-tauri/src/ai.rs`, `qwen.rs`의 요약·답장) | B |
| 2 | 문서 플러그인의 40턴 하위 에이전트(`plugins/documents/gate/gate.mjs`) | 해결(D2) |
| 3 | 메일·연락처·캘린더가 한 프로세스·한 DB이고 서로 import·쓰기 | C |
| 4 | 앱 안의 자체 스케줄(IDLE·폴링, 큐 30초, 틱 20초, CardDAV 15분, 캘린더 5분, 숨은 창 자동 생성) | A(메일) · C(연락처·캘린더) |
| 5 | 메일 → 문서 CLI 직접 실행(`qwen.rs` `open_in_documents`) | 해결(D1) |
| 6 | MCP 계약 없음: 실행 인자·정규식·HTTP 호출, 결과가 창에만 남음 | A |
| 7 | 허브가 앱 저장소를 직접 읽음(`tools/recall/recall.mjs`의 문서 색인) | 해결(D1) |
| 8 | `addons/google-mail`·`google-calendar`가 메일·캘린더 앱과 관심사 중복 | D |

- **A 계약 기반**: 앱 MCP 규약과 공용 라이브러리, 메일 MCP 서버, 허브의 MCP 클라이언트·스케줄·임대·변경 수신·색인, 헤드리스 메인 작업. 메일 자체 스케줄을 끈다.
- **B 지능 회수**: 앱의 모델 호출과 도구 루프를 제거한다. 앱 AI 패널과 문서 AI 창구는 qwen 메인 스레드의 대화 창구가 된다.
- **C 분리**: 연락처·캘린더를 독립 엔진·저장소·MCP 서버로 분리하고 기존 데이터를 이전한다. 앱 사이 흐름을 허브 워크플로로 옮긴다.
- **D 정리**: 문서·디스크·에어드롭 MCP 서버, 허브의 직접 저장소 읽기 제거, 중복 애드온 통합.
