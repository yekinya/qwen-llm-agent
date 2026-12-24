# 메일

[Velo 0.4.21](https://github.com/avihaymenahem/velo/tree/ec47a7a5095bb5deffc24e9b6812e39107508dbe)의 Tauri 메일 클라이언트를 로컬 에이전트용으로 빌드한다. 원저자는 Avihay이며 Apache-2.0 원문은 LICENSE.velo에 있다. velo.patch는 이 프로젝트에서 변경한 소스와 테스트다. 빌드 산출물과 수정 가능한 체크아웃은 .local에만 둔다. 로컬용 서명을 사용하며 원본의 자동 업데이트는 끈다.

## 설치와 검증

- 일반 터미널에서 `qwen mail setup`을 실행한다. Git, Node.js와 npm, Rust stable, 플랫폼별 [Tauri 빌드 도구](https://v2.tauri.app/start/prerequisites/)가 필요하다. macOS는 Xcode 명령행 도구와 Homebrew openssl@3, Linux는 WebKitGTK와 OpenSSL 개발 패키지, secret-tool 및 잠금 해제된 비밀 저장소가 필요하다. Linux에서는 해당 배포판에서 직접 빌드한다.
- 이 Mac에서는 `qwen mail status`, `qwen mail open`으로 확인한다. 일반 사용자 세션의 전용 창에서 받은메일, 검색, 작성, 첨부파일을 다룬다. 소유자 승인 없이 발송하는 명령은 두지 않는다.
- 배포 전 원저작권 표시와 종속성 라이선스를 확인한다.

## 계정 연결

| 계정 | 명령 | 연결 확인 |
| --- | --- | --- |
| Google | `qwen mail connect gmail` | IMAP 993, SMTP 465 TLS. 2단계 인증 후 [앱 비밀번호](https://myaccount.google.com/apppasswords) 발급 |
| [네이버](https://help.naver.com/service/30029/contents/21344?lang=ko) | `qwen mail connect naver` | IMAP 993 TLS, SMTP 587 STARTTLS, 로그인 ID, 2단계 인증과 애플리케이션 비밀번호 |
| [카카오](https://cynapse.co.kr/help/mail/kakao/) | `qwen mail connect kakao` | imap.kakao.com 993, smtp.kakao.com 465 TLS. 서비스 설정에서 IMAP 사용과 로그인 이름 확인 |
| [다음·한메일](https://cs.daum.net/faq/service/43/category/9234/detail/17988) | `qwen mail connect daum` 또는 `qwen mail connect hanmail` | imap.daum.net 993, smtp.daum.net 465 TLS. 서비스에서 사용하는 ID 확인 |
| Outlook | `qwen mail connect outlook` | imap-mail.outlook.com 993 TLS, smtp-mail.outlook.com 587 STARTTLS. OAuth 전용 계정 제외 |
| iCloud | `qwen mail connect icloud` | imap.mail.me.com 993 TLS, smtp.mail.me.com 587 STARTTLS. Apple 앱 암호 필요 |
| 기타 | `qwen mail connect imap` | 회사 서버 등의 제공자별 TLS와 로그인 정책 확인. 앱 비밀번호가 허용된 Gmail도 이 경로로 연결 가능 |

서비스 뒤에 주소를 선택적으로 붙인다. 생략 시 소유자 입력 창에서 주소와 앱 비밀번호를 차례로 받는다. 일반 터미널에서는 숨김 입력을 사용한다. 채팅이나 명령행으로 비밀번호를 받지 않는다. 앱의 ‘Google 로그인으로 연결’은 Gmail API와 웹 앱용 OAuth 클라이언트 ID, 보안 비밀, 리디렉션 `http://127.0.0.1:17248` 설정이 필요하다.

받기와 보내기 서버가 모두 검증된 뒤 저장한다. 자동 제안은 주소 도메인 기준이다. 서버가 추정된 경우 비밀번호를 제출하기 전에 신뢰할 수 있는 서버인지 직접 확인한다. 지원 범위는 Gmail API 또는 IMAP과 SMTP를 제공하는 서비스다. POP 전용, Exchange 전용, 조직 관리자 차단 계정은 연결을 보장하지 않는다.

## 유지보수

- 배포 경로는 macOS의 `.local/Mailbox.app`, Linux의 `.local/mailbox`다. 식별자, DB 파일명과 키체인 이름은 유지한다. 구버전이 실행 중이면 종료한 뒤 새 버전을 연다.
- `build.sh`는 `tauri-plugin-sql` 2.3.2를 `.local/tauri-plugin-sql`로 복사해 SQLite 연결 풀을 1개로 고치고 `.local/.cargo/config.toml`의 `[patch.crates-io]`로 연결한다. 앱은 `BEGIN`, 쓰기, `COMMIT`을 따로 호출하는데 풀이 여러 연결이면 이 호출들이 서로 다른 연결로 가서 한 연결이 쓰기 잠금을 쥔 채 남고, 이후 모든 쓰기가 5초 대기 뒤 `database is locked`로 실패한다. 받은 메일이 저장되지 않던 원인이다. 고정된 `Cargo.lock`은 빌드 뒤 되돌린다.
- `build.sh`가 공용 CSS 둘을 체크아웃에 복사한다. 복사본은 패치에 넣지 않는다. 새 파일은 `.local/velo`에서 `git add -N 파일`로 표시한다. 고정 버전의 깨끗한 복제본에서 `git apply --check`로 확인한다.
- [공통 브랜딩](../../branding/README.md)에서 생성해 복사한 아이콘은 패치에 넣지 않는다. 패치 재생성 명령은 `git diff HEAD --binary -- . ':(exclude)src-tauri/icons' > ../../velo.patch`다.
- 에이전트 루트에서 `node --test tests/apps/workbench.test.mjs plugins/mail/test/intent.test.mjs plugins/mail/preview/preview.test.mjs`와 `python3 -IB plugins/mail/test/test_connect.py`를 실행한다. 앱은 `build.sh`의 Vitest 목록과 `cargo test --manifest-path plugins/mail/.local/velo/src-tauri/Cargo.toml handoff::tests`로 확인한다. 소유자 입력을 바꾼 뒤에는 `(cd openclaude && ../bin/bun run scripts/build.ts)`로 CLI도 다시 빌드한다.
- 체크아웃과 npm 패키지 준비 후 `node plugins/mail/preview/shoot.mjs`로 모의 화면을 촬영한다. 미리보기는 전용 브라우저와 가짜 데이터만 쓰며 `.local/preview/`에 저장한다. 배포 앱에는 포함하지 않는다.

## 정보 흐름

- 단독 세션은 기존 소유자 로그인 창과 쓰기 전용 경로를 쓴다. 호스트가 앱에 중복을 확인하고 IMAP LOGIN과 SMTP AUTH를 검증한다. 확인된 값은 전용 암호화 보관소의 `mail:<주소>`에 보관한다. 앱에는 데이터 폴더에 소유자만 읽고 쓰는 0600 일회용 파일로 전달한다. 일회용 난수는 표준 입력과 MCP의 `account_import`로 전달한다. 앱은 소유자·파일 형식·권한·60초 수명을 확인하고 읽기 전에 경로를 지운다. 저장 확인이 없으면 성공으로 보고하지 않는다. 호스트가 강제 종료되면 만료된 파일이 남을 수 있다.

- 시스템 키체인에서 얻은 키로 SQLCipher 연결을 초기화한다. macOS 데이터 경로는 `~/Library/Application Support/com.qwen.localmail/qwen-mail.db`다. 키나 DB를 따로 폐기하면 로컬 자료를 읽을 수 없다. 재빌드 후 macOS가 키체인 접근을 다시 확인할 수 있다. 암호화 범위는 DB다. 따로 저장한 첨부파일, 시스템 알림과 로그, OS 캐시는 별도 관리한다.
- 메일 업무는 `.mcp.json`에 등록된 표준 입출력 서버 `mcp/server.mjs`를 사용한다. 엔진이 꺼져 있으면 `--engine`으로 시작하며 `--hidden`도 창을 열지 않는다. 허브는 `sync_run`과 `watch_start`·`watch_renew`·`watch_stop`으로 수신을 관리한다. 창을 열어도 자동 동기화하지 않는다.
- `spoke://mail/changes` 갱신 알림을 받으면 `changes_list`의 `next_cursor`를 이어서 사용한다. 30일 또는 10만 건 보존 범위를 벗어나면 `reset`을 확인하고 `messages_search`에 빈 `terms`와 `include_trash: true`를 지정해 재색인한다. 메일 ID와 대화 ID는 응답 값을 그대로 사용한다.
- 도구 검사에는 `node --test mcp/server.test.mjs`를 사용한다. 소켓 바인드가 허용된 macOS에서 [헤드리스 통합 검수](test-integration/README.md)를 진행한다.
- `.agent/cli/profile.json`의 `disabledPlugins`에 `mail`을 추가하면 해당 프로젝트에서 실행하지 않는다. 실사용 계정과 테스트용 메일을 자동 생성하거나 원격으로 발송하지 않는다.
