# 저장 공간 플러그인

- macOS에서 `brew install ncdu`로 [ncdu 2.x](https://dev.yorhel.nl/ncdu/man)를 준비한다. Linux는 배포판 패키지를 사용한다. Python 3.9 이상을 사용한다.
- `qwen disk scan`은 `ncdu --ignore-config -rr -x -0 -e -o -`로 각 위치를 한 번씩 읽는다. ncdu 삭제와 셸 실행은 꺼진다. 홈 폴더와 macOS의 /Applications, /Library를 검사하며 다른 볼륨, 운영체제 영역은 따라가지 않는다. 파일 내용은 읽지 않는다. 전체 용량은 홈 볼륨 기준이다. 숨김, 권한, 하드 링크, APFS 공유 블록에 따라 추정치가 달라진다.
- 최근 보고서 한 개를 `~/.qwen4-private/reports/storage.html`에 소유자 전용 권한으로 저장한다. 보고서에는 대용량 파일 등의 경로가 평문으로 포함된다. 외부 요청이나 삭제 버튼은 없다. 브라우저를 열지 않으려면 `qwen disk scan --no-open`을 사용한다.
- `qwen disk review`는 재검사 후 macOS에서만 네이티브 확인 창을 연다. 선택 가능한 폴더는 src/scan.py의 REBUILD 및 제한된 게임 UnityCache다. 알려진 캐시 형식만 있는지 점검한다. 사용자 확인 뒤 소유자, 경로, 파일 종류와 변경 여부를 다시 검사하고 /usr/bin/trash로 한 폴더만 이동한다. 휴지통은 비우지 않는다. 복구하려면 Finder 휴지통에서 해당 항목의 원래 위치로 되돌리기를 사용한다. 복구할 때 같은 이름의 새 폴더가 있으면 먼저 확인한다.
- `qwen disk backup`은 확인한 Unity 데이터 한 폴더를 `~/QwenBackups` 아래 고유 위치로 복사하고 양쪽 파일의 SHA-256을 대조한다. 같은 디스크에 백업하므로 추가 공간이 필요하다. 게임이 자체 포맷을 쓰거나 다른 위치에 파일을 저장하면 자동 식별되지 않을 수 있다. 구매 에셋, 프로젝트 Library, [영구 저장 데이터](https://docs.unity3d.com/kr/current/ScriptReference/Application-persistentDataPath.html)는 정리 후보에서 제외한다. UnityCache 중 사용자 캐시 하위의 __data와 __info만 들어 있는 제한된 폴더도 백업 성공 후에만 이동한다.
- `.agent/cli/profile.json`의 `disabledPlugins`에 `disk`를 넣으면 해당 프로젝트에서 비활성화한다. 분석 자체로 개인정보가 노출될 수 있으므로 보고서를 공개 저장소에 추가하지 않는다.
