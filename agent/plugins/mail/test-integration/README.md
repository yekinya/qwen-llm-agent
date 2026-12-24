# 로컬 메일 통합 검수

macOS에서 메일 플러그인 루트를 작업 폴더로 사용한다. Python 3.9 표준 라이브러리와 로컬에 준비된 Java 21, GreenMail 2.1.18, Node 및 Rust 도구를 사용한다. 모든 서버 주소는 `127.0.0.1`이다. 방화벽이나 샌드박스가 포트 열기를 차단하면 해당 오류를 기록하고 서버가 필요한 단계는 중단한다.

## 1. 서버를 시작하고 메일 넣기

```sh
python3 -I test-integration/greenmail.py start
python3 -I test-integration/greenmail.py status
python3 -I test-integration/greenmail.py seed --count 300
```

서버는 `.local/greenmail/greenmail-standalone-2.1.18.jar`를 `/opt/homebrew/opt/openjdk@21/bin/java`로 실행한다. PID와 로그는 `.local/greenmail/run/`에 둔다. SMTP 3025와 IMAP 3143은 시드와 실시간 메일에, SMTPS 3465와 IMAPS 3993은 앱과 Rust 테스트에 사용한다. 세 계정 `owner@example.org`, `colleague@example.org`, `news@example.com`의 암호는 모두 `test-pass`다. 실제 계정을 추가하지 않는다.

빈 서버에 기본 시드를 한 번 넣으면 소유자 계정에 받은 편지함 포함 20개 폴더와 300통이 생긴다. 받은 편지함은 240통 중 80통이 읽지 않은 상태이고 정크는 8통이다. 서버가 계층 구분자로 점을 사용하므로 `업무.회의`와 `업무.계약`은 하위 폴더이고 `업무/2026`은 슬래시를 포함하는 이름이다. 한글은 IMAP 수정 UTF-7로 전송한다.

시드는 실행일 00:00 UTC까지 729일에 걸쳐 Date와 INTERNALDATE를 함께 지정한다. 같은 기준일과 개수에서 같은 메시지를 만든다. 재실행하면 메일을 추가하므로 처음부터 다시 확인하려면 서버를 중지한 뒤 시작한다. 서버 재시작 후 기존 앱 캐시를 재사용하면 UID가 겹칠 수 있다. 아래 정리 절차를 참고한다.

## 2. 자동 테스트

```sh
python3 -I -B -m unittest discover -s test-integration -b
export CARGO_HOME=$REPO/.agent-local/toolchains/rust/cargo
export RUSTUP_HOME=$REPO/.agent-local/toolchains/rust/rustup
export PATH="$CARGO_HOME/bin:/opt/homebrew/bin:$PATH"
export OPENSSL_DIR="$(brew --prefix openssl@3)"
export CARGO_NET_OFFLINE=true npm_config_offline=true
(cd .local/velo && npm test -- src/services/mailImport.test.ts && npx tsc --noEmit -p .)
(cd .local/velo/src-tauri && cargo test)
(cd .local/velo/src-tauri && cargo test --lib greenmail::memory_header_sync_300 -- --ignored --nocapture)
(cd .local/velo/src-tauri && GREENMAIL=1 cargo test -- --ignored --skip headless_mcp_sync_and_idle --nocapture)
```

마지막 명령만 서버와 기본 시드가 필요하다. 목록과 검색, 최신 UID부터 200건씩 머리 FETCH, 존재하지 않는 UID로 정상 빈 응답을 확인한다. 두 경우 모두 원시 TCP 재시도 횟수가 0이어야 한다. 기본 받은 편지함의 묶음 크기는 200건과 40건이다. 각 묶음과 300통 수신에 걸린 시간을 로그로 확인한다.

포트를 열 수 없는 환경에서는 `memory_header_sync_300`을 단독 실행한다. `GreenMailMemory.java`가 같은 300통 시드를 메모리에 넣고 GreenMail의 IMAP 요청 처리기와 Rust를 파이프로 연결한다. 측정 범위는 로그인 후 LIST·STATUS·SEARCH·FETCH와 응답 파싱까지다. TCP·TLS, 앱 IPC 및 DB 저장 시간은 포함하지 않는다. 수신 순서, 한글 미리보기, 첨부 75개, 빈 UID, 증분 검색과 개별 본문 수신도 검사한다.

플래그 추가·해제(`\Seen`, `\Flagged`, `$MailFlagBit0`), UID MOVE, 삭제와 EXPUNGE는 별도의 임시 폴더에서만 검사한다. 발송 테스트는 소유자가 동료에게 보낸 고유한 메시지를 동료의 받은 편지함에서 확인한다. Rust 테스트는 앱이나 키체인을 열지 않는다.

## 3. 테스트 앱 빌드와 등록

위의 도구 환경을 설정한 뒤 빌드를 허용한 호스트 터미널에서 실행한다. 테스트 빌드는 로컬 소스와 캐시를 사용한다. 격리 기준은 [테스트 프로필](profile.md)에 있다.

```sh
MAIL_PROFILE=test ./build.sh
python3 -I test-integration/account.py
```

등록 결과는 `connected` 또는 이미 등록된 경우 `exists`다. 이 결과는 계정 저장 상태만 나타낸다. 동기화가 끝났는지는 다음 단계에서 확인한다.

## 4. 상태와 화면 확인

```sh
.local/MailboxTest.app/Contents/MacOS/velo --mail-cli status
python3 -I test-integration/greenmail.py live
```

상태 명령은 창 없이 JSON 한 줄을 출력한다. `accounts`와 `threads`는 전체 개수, `last_sync_at`은 계정과 폴더 중 가장 최근 동기화 시각(유닉스 초)이다. `folders`의 각 항목에는 계정 순번 `account`, 폴더명 `folder`, 저장된 메일 수 `messages`, 읽지 않은 수 `unread`, 저장된 최대 UID `max_uid`가 있다. 빈 폴더의 최대 UID와 동기화 기록이 없는 시각은 `null`이다. 초기 DB가 없거나 키를 읽을 수 없으면 오류 JSON과 종료 코드 1을 반환한다.

- 동기화 기간을 전체로 두고 메일상자별 제한을 충분히 높인 상태에서 최초 수신을 확인한다. 기간을 30일, 90일, 1년으로 바꿔 오래된 메일이 제외되는지도 확인한다.
- 한글 폴더, 계층, 여러 명의 참조, 답장 연결, 표와 인라인 이미지, 첨부 표시를 확인한다. PNG 외 첨부는 작은 가짜 파일이다. 원격 이미지 주소는 차단 확인용이며 원격 콘텐츠 로드를 누르지 않는다.
- 보관, 정크, 다른 폴더로 이동, 읽음과 깃발 변경, 휴지통 이동과 영구 삭제를 차례로 검수한다. 새로 고친 뒤 상태 JSON과 화면을 비교한다. 발송 수신자는 위 가짜 계정만 사용한다.
- `live`는 동료가 소유자에게 즉시 한 통, 이후 30초마다 한 통씩 보낸다. 다른 터미널에서 상태를 조회하고 동기화할 때 목록 위에 새 행이 추가되는지 본다. 밝은 모드와 어두운 모드, 콘솔 오류와 외부 요청 유무도 확인한다.

## 5. 정리

`live`는 Ctrl+C로 끝낸다. **메일 테스트** 앱을 완전히 종료한 뒤 서버를 중지한다.

```sh
python3 -I test-integration/greenmail.py stop
```

서버의 메일은 메모리에서 사라진다. 중지 명령은 PID와 JAR 경로가 일치할 때만 종료 신호를 보낸다. 앱 DB와 키는 유지된다. 테스트 번들(`*.test`)은 DB 키를 키체인이 아니라 같은 폴더의 `db.key`(0600)에 둔다. 다시 빌드할 때마다 임시 서명이 바뀌어 키체인 확인 창이 뜨고 엔진이 멈추기 때문이다. 실제 번들은 계속 키체인을 쓴다. 완전 초기화가 필요할 때만 Finder에서 `~/Library/Application Support/com.qwen.localmail.test`(연락처·캘린더는 `com.qwen.localcontacts.test`, `com.qwen.localcalendar.test`)와 `.local/*Test.app`을 확인하고 휴지통으로 옮긴다. 폴더를 지우면 키도 함께 없어진다. 이전 방식으로 만든 키체인 항목(서비스 `com.qwen.local*.test`, 계정 `qwen-mail-v1`)은 더 쓰지 않는다. 지울 때는 서비스 이름이 정확히 일치하는 항목만 선택하고, 접두사 검색 결과를 일괄 삭제하지 않는다.

## 헤드리스 MCP와 IDLE

별도의 빈 테스트 프로필과 새로 시작한 GreenMail에서 진행한다. 일반 시드에는 보낸 편지함도 포함되므로 이 검사에서는 300통 모두 받은 편지함에 넣는다. 테스트 번들을 준비한 뒤 메일 플러그인 루트에서 실행한다.

```sh
python3 -I test-integration/greenmail.py seed --count 300 --inbox-only
(cd .local/velo/src-tauri && GREENMAIL=1 cargo test --offline --lib greenmail::headless_mcp_sync_and_idle -- --ignored --nocapture)
```

검사는 테스트 계정을 MCP로 등록하고 기간과 수량 제한을 해제한다. 창 없이 동기화한 뒤 수신 변경 300건을 확인한다. 60초 임대 중 로컬 SMTP로 1통을 추가하고 10초 이내 구독 알림과 301번째 수신 변경을 검사한 뒤 임대를 해제한다. 검사가 끝나면 테스트 앱을 직접 종료한다.
