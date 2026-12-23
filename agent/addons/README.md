# 선택 패키지

설치본의 `agent/addons/<id>/` 폴더 전체를 함께 제공한다. 폴더를 제외하면 해당 공급자도 제외된다. 코어는 `search`, `analyze`, `agenda`, `send`, `control` 역할을 사용한다. 검색과 분석만 기본 활성 상태로 배포할 수 있다. `_shared`는 선택 패키지 간에만 공유하는 코드다.

| 제공 패키지 | 역할 및 범위 |
| --- | --- |
| [`desktop`](../../doc/tech/desktop.md#화면-캡처와-마우스-조작) | 프로젝트와 운영체제의 권한을 확인하고 사용자가 1회 승인한 화면 캡처 또는 마우스 조작을 실행한다. |
| `coupang`, `naver` | 검색창에 공개 키워드를 넣고 광고 표식과 추적 주소를 제외해 상품명, 표시 가격, 원문을 수집한다. 둘 다 `_shared/shop.mjs`를 사용한다. |
| `naver-web` | 네이버 통합검색에서 제목과 원문 링크를 수집한다. 게시자·작성일·광고 링크는 제외하고 본문 확인 여부를 구분한다. |
| `match` | 제목의 필수·제외·일치 단어를 기준으로 후보 순서를 정한다. 없으면 소스별 목록을 보존한다. 제품 상세 호환성을 보증하지 않는다. |
| `web-search` | 일반 웹 검색과 원문 링크 수집을 지원한다. |
| `google-calendar` | 기본 캘린더의 오늘과 내일 일정, 반복 일정의 개별 발생을 읽는다. |
| `google-mail` | 최근 14일의 ICS 첨부 메일 중 최대 10건을 확인한다. 종일 또는 UTC 시각의 단일 초대만 가져온다. 일반 본문, 반복 규칙, 지역 시각만 있는 초대는 추론하지 않는다. |
| `google-drive` | 전송을 승인한 일반 자료를 새 파일로 업로드한다. |
| `slack` | 승인한 Markdown을 Incoming Webhook으로 전송한다. 3,000자를 넘기면 중단한다. |

## 공개 검색

`qwen browser search "허브 사용 후기"`는 기본 배포에서 한국어 검색을 네이버 통합검색으로, 다른 일반 검색을 DuckDuckGo Lite로 먼저 보낸다. 결과가 없을 때 다른 일반 검색 서비스 한 곳을 추가로 시도할 수 있다. 에이전트 중계 경로는 프로젝트의 활성 검색 목록을 사용하며 단독 셸 명령은 배포 기본값을 따른다.

| 명령 | 범위 |
| --- | --- |
| `qwen browser search "네이버 허브 후기"` | `naver-web`의 통합검색 제목과 원문 링크 |
| `qwen browser search "유튜브 허브 후기"` | `youtube`의 동영상 제목과 재생 주소. 영상 내용은 미확인 |
| `qwen browser search "구글 허브 후기"` | `google-search`의 공개 결과. 추가 확인 화면이 뜨면 해당 조회 종료 |

명시한 사이트가 사용할 수 없는 상태면 다른 서비스로 전송하지 않는다. 여러 사이트를 요청할 때는 한 곳씩 조회한다. 보안 확인을 자동으로 처리하지 않는다. `browserSearch` 매니페스트의 `url`과 `param`으로 고정 검색 주소를 등록하고 `match`로 명시적 요청을 구분한다. `prefer`는 일반 조회에서 우선할 조건이고 `explicitOnly`는 사용자가 지정할 때만 쓰는 경로다.

## 사용 예

- “네이버에서 USB 허브 검색해줘” 또는 `/life query naver-web USB 허브`는 통합검색을 사용한다. “네이버 쇼핑에서 USB 허브 찾아줘” 또는 `/life query naver USB 허브`는 쇼핑 전용 페이지부터 확인한다. 두 패키지는 `_shared/naver.mjs`를 함께 사용한다.
- 비로그인 쇼핑 조회가 실패하면 통합검색에서 공개 상품 링크를 한 번 확인한다. 실제 상품 경로가 없는 광고·추적 중계 주소는 제외한다. 표시 가격은 같은 상품 영역에서 확인한 경우만 기록한다. 조회 실패와 대체 출처를 함께 표시하며 제품 사양이나 호환성까지 확인했다고 보고하지 않는다. 로그인을 요청한 경우에는 비로그인 조회로 전환하지 않는다.

- `/life query shop 맥북 +HDMI 듀얼 확장 -미러링`으로 설치된 두 쇼핑 소스를 비교한다. `+`는 제목의 필수 단어, `-`는 제외 단어다. 검색창에는 일반 단어만 보낸다. 터미널에서는 `qwen life query shop`을 실행하고 숨김 입력을 사용한다.
- `/life login naver 맥북 HDMI 허브` 또는 `qwen life query naver login`은 별도 Chromium 창에서 소유자 로그인을 최대 2분 기다린다. 로그인 확인 후 같은 브라우저 컨텍스트에서 검색한다. 쿠키·브라우저 상태를 다음 실행에 저장하지 않는다. 인증, 사이트 차단, DOM 변경으로 실패하면 해당 소스만 미확인으로 보고한다. `qwen life import shop`에서 직접 검토한 제목과 HTTPS 주소, 표시 가격을 입력해 비교할 수 있다.
- 맥북 외장 화면을 비교할 때는 모델·칩, 뚜껑 개폐, 두 화면의 해상도·주사율, HDMI·DP 단자, 드라이버 요구 여부를 제품 설명서에서 확인한다. 단자 수만으로 독립 확장을 단정하지 않는다.
## 계정 연동

- Google Cloud에서 필요한 API를 활성화하고 [데스크톱 앱 OAuth 클라이언트](https://developers.google.com/identity/protocols/oauth2/native-app)를 만든다. 앱 설정 JSON은 프로젝트·저장소 밖에 안전하게 관리한다. 파일 선택은 macOS의 기본 대화상자 또는 Linux의 Zenity를 이용한다. 원본 파일은 Qwen이 삭제하지 않는다.
- `/life connect google-mail`, `/life connect google-calendar`, `/life connect google-drive` 중 요청한 서비스만 연결한다. 설정 파일을 선택할 수 없으면 터미널에서 `qwen life connect 플러그인ID`로 클라이언트 ID와 시크릿을 숨김 입력한다. 소유자가 시스템 브라우저에서 로그인하고 동의한다. 앱은 PKCE와 일회용 state를 검증하고 갱신 자격을 프로젝트별로 암호화한다. [Google 권장 보관 방법](https://developers.google.com/identity/protocols/oauth2/resources/best-practices)을 참고한다.
- Gmail은 읽기 전용 범위를 요청한다. 연결 확인은 [프로필](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/getProfile)의 `historyId`만 조회한다. 일정 수집은 별도 요청에 따라 [Calendar 이벤트 목록](https://developers.google.com/workspace/calendar/api/v3/reference/events/list) 또는 [Gmail의 일정 초대](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get)를 읽는다. 정기 조회가 필요할 때만 `qwen life schedule google-calendar 3`처럼 소스별로 등록한다.
- 전송용 `google-drive`는 같은 방식으로 해당 범위만 연결한다. `slack`은 프로젝트가 발급받은 [Incoming Webhook](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/)을 숨김 입력한다. 전송할 때 `qwen life send google-drive 일반자료ID xlsx` 또는 `qwen life send slack 일반자료ID md`로 검토한 후 한 번 승인한다. [Drive 파일 업로드](https://developers.google.com/workspace/drive/api/guides/manage-uploads) 이후 원격 파일을 자동 삭제하지 않는다.
- 프로젝트마다 `qwen life disable ID`, `qwen life enable ID`로 적용 여부를 선택한다. `qwen life disconnect ID`는 로컬 연결 자격을 삭제한다. 제공자 측 OAuth 동의나 Webhook 자체의 철회는 해당 서비스에서 관리한다.

## 확장 규약

오너의 직접 연동을 지원하려면 `plugin.json`의 `authorization`에 `method`를 `oauth-desktop`으로, `names`를 서비스 호출 별칭 목록으로, `access`를 오너가 읽을 수 있는 권한 설명으로 지정하고 최상위 `scope`를 명시한다. `authorize`는 기존 연결을 확인하거나 오너가 동의한 뒤 호스트 내부에만 `verified`, `credentials`, `reused`를 반환한다. 인증 취소나 검증 실패 시 `reason`만 반환한다. 대화에서 권한 범위, 인증 주소, 파일 경로, 토큰을 입력받지 않는다.

신뢰하고 검토한 코드만 설치한다. 호스트가 독립 프로세스에서 코드를 실행하므로 임의의 웹사이트가 제안하는 코드를 내려받아 자동 등록하지 않는다. 각 패키지에는 영문 소문자와 숫자, 하이픈의 고유 ID를 사용한다. 매니페스트에 `id`와 `capability`를 지정하고 필요할 때만 `group`, `trigger`, `interactive`, `fields`, `scope`를 넣는다. `trigger`는 소유자 요청을 고르는 정규식이다. 활성화 시 진입 파일과 매니페스트의 해시를 확인한다. 공유 의존성은 별도 검토한다.

`index.mjs`는 JSON 요청을 받아 JSON 객체를 반환하는 기본 함수를 내보낸다. 표준 출력에 로그를 쓰지 않는다. `connect`는 숨김 입력 `fields`로 `credentials`를 반환한다. `search`는 `query`와 `interactive`를 받아 `{status,rows}`를 반환한다. 각 행의 필드는 `title, url, value, summary`다. `analyze`는 원문과 제목을 유지한 행들을 반환한다. `agenda`는 `from, to`를 받고 `{events:[{id,title,start}]}`를 반환한다. 시작값에는 시간대가 있는 ISO 일시나 종일 날짜를 사용한다. `send`는 문서의 `name, format, mime, bytes`를 받고 `{ok:true}`로 성공을 알린다. `bytes`는 Base64다. 비밀번호, 토큰, 수신자, 메일 원문을 반환하거나 로그에 남기지 않는다.
