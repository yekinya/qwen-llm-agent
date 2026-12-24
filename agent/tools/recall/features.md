# Qwen 에이전트 핵심 기능

로컬 Qwen 모델이 이 Mac에서 코딩, 디자인, 브라우저 작업, 계정·서버 연동을 처리한다. 대화로 요청하면 필요한 도구를 고른다. 아래 명령은 세션 안에서 모델이 쓰고, 오너가 터미널에서 직접 써도 된다.

## 작업 이력과 매뉴얼
- `qwen recall` 내가 한 요청, 방금 끝난 작업, 지금 하는 작업, 매뉴얼, 이 기능 목록을 한 번에 정리
- `qwen recall requests [검색어]` 지난 요청과 결과 · `last` 방금 끝난 작업 · `now` 진행 중인 작업 · `manuals [검색어]` 매뉴얼과 저장된 지식 · `features` 이 문서
- `/result` 마지막 작업 결과 · `/evaluation` 작업 평가 · `/threads` 진행 중인 작업자 · F6 작업 목록

## 코딩과 디자인
- 웹·게임·앱 요청은 계획 → 작업자 위임 → 테스트·빌드 → 화면 검수 순서로 처리
- 작업 종류에 맞는 품질 매뉴얼(웹 디자인 스타일, 게임, 3D, 이미지)을 자동으로 읽음 · `qwen manual 주제`
- `qwen knowledge search 검색어` 위키·문서 라이브러리와 프로젝트 지식 검색
- 워크트리로 격리 작업 · `qwen -w 이름`

## 문서
- `qwen doc open 파일` 로컬 문서 창과 그림 표시, 오른쪽 문서 대화 · `qwen doc edit 파일` 항목 편집과 수정본 저장
- `qwen doc status` 설치 확인 · `qwen doc setup` 공용 라이브러리와 브라우저 준비

## 브라우저
- `qwen browser capture 폴더|URL` 화면 촬영 · `qwen browser flow` 클릭·입력 흐름 테스트
- `qwen browser login https://사이트/로그인` 사이트 로그인 · 아이디·비밀번호는 입력 창으로 받아 암호화 보관, 실패하면 폐기
- 사람 확인(캡차, Cloudflare)이 있는 사이트는 오너 화면에 창을 띄우고 값을 채워 둠 · 2차 인증 코드는 1분 기다림
- `qwen browser sites` 로그인해 둔 사이트 목록

## 계정과 서비스 연동
- 작업 브라우저 · `qwen browser open 주소` 후 `find`·`click`·`fill`·`press`·`look`으로 이어서 조작 (사이트마다 열린 채 유지, 로그인 보관, 24시간 유지 접속) · 기본은 창 숨김(위임), `qwen browser show`/`hide`로 공동 작업 전환
- 직접 로그인 · 로그인 입력 창에서 "직접 로그인"을 고르거나 "내가 직접 할게"라고 하면 `qwen browser login 주소 --self`로 빈 창만 열고 오너의 로그인을 기다림 (사이트별로 기억)
- 구글 · `qwen browser login https://accounts.google.com` 한 번으로 Gmail·Drive·Calendar·연락처 세션 유지 (원격 제어 없는 창에서 오너가 로그인) · 이후 `qwen browser flow`로 조회
- `qwen google` 구글 OAuth API로 조회 (오너가 Google Cloud 클라이언트를 만든 경우의 선택 사항)
- `qwen airdrop 파일` 근처 Apple 기기로 AirDrop
- `qwen access ssh|sftp|git|smb|aws|bluetooth` 서버·저장소·공유 폴더·AWS·블루투스 · 키 파일을 찾아 시도하고, 안 되면 입력 창으로 받아 보관
- `qwen access list` 접속해 둔 대상과 이력 · `qwen life` 알림·일정·검색 플러그인

## 세션
- `/reload` 세션을 끄고 이어서 다시 시작 · `qwen -c` 마지막 대화 이어서 시작
- `/yolo` 모든 확인 질문을 권장안으로 자동 처리 (원격 삭제·변경은 계속 확인)
- `/login` 프로젝트 로그인 정보 등록 · `/shared 메모` 다른 세션에 인계 · `/goal 목표` 목표 설정
- `/usage` 토큰 사용량 · `/session-info` 세션 정보 · `/help` 명령 목록

## 보안
- 비밀번호·토큰·키 암호는 `~/.qwen4-private`의 암호화 보관소(키는 로그인 키체인)에만 저장하고 모델에게 보여 주지 않음
- 기본은 전체 접근 · `rm -rf` 같은 파괴 명령은 막음 · 원격 대상 첫 접속과 변경은 오너 승인

## 작업 폴더 규칙
- 오너에게 보여 줄 결과는 프로젝트 루트의 작업 폴더(`{프로젝트}/{작업}/`)에 둔다
- 작업 중 임시 파일은 `.agent-local/tmp/{요청ID}/` 아래에 둔다 · 프로젝트 상태는 `.agent/`
