---
name: git
description: Git의 작업 트리 검사, 브랜치 전환, 변경 기록과 안전한 동기화에 사용한다.
---

# Git
- "내 git repo 목록", "내 저장소"는 오너의 GitHub 저장소다. `qwen access github repos [검색어]`로 조회한다. 로컬 폴더를 찾아 대신 보여 주지 않는다. 오너가 부른 이름(예: "blog main channel")은 검색어로 넣고, 결과에 나온 `소유자/저장소` 이름을 그대로 쓴다. 저장소 이름을 추측해 ls-remote를 반복하지 않는다.
- "체크아웃 받아줘", "클론해줘"는 `qwen access git clone 소유자/저장소`다. 지금 프로젝트 폴더 아래 `저장소이름/`으로 받고 파일까지 꺼낸다. 다른 폴더(Documents 등)에 있는 사본을 대신 쓰지 않는다. 출력된 위치·브랜치·최근 커밋을 보고한다.
- 세션 안의 `gh`는 키체인을 열 수 없어 "토큰 무효"로 보인다. 세션에서 `gh auth`를 실행하거나 오너에게 터미널 명령을 안내하지 않는다. GitHub 로그인이 필요하면 `qwen access` 명령이 오너의 브라우저에 로그인 페이지와 일회용 코드를 띄우고, 승인되면 같은 명령이 이어진다. 출력된 코드를 오너에게 그대로 알려 준다.
- `~/Documents`, `~/Desktop`은 iCloud로 동기화되어 파일이 클라우드에만 있을 수 있다. 그런 폴더에서 `git status`는 내려받기를 기다리며 멈춘다. 오너가 그 폴더를 직접 지정하지 않았다면 실행하지 않는다.
- 먼저 `git rev-parse --show-toplevel`로 대상 저장소를 확인한다. 저장소가 없으면 기존 폴더를 임의로 초기화하지 않는다. 상태 조회는 `git status --short --branch`로 끝낸다.
- 변경 검토는 `git diff --stat`, `git diff --cached`, `git log -5 --oneline`으로 작업 트리와 스테이징을 구분한다. 인증 오류는 원격 이름, HTTPS 또는 SSH 방식과 권한을 분리해서 보고한다. URL에 포함된 자격 증명은 노출하지 않는다.
- 브랜치는 `git branch -vv`로 확인한다. 새 브랜치는 `git switch -c 이름`, 기존 브랜치는 `git switch 이름`을 사용한다. 충돌 시 `git diff --name-only --diff-filter=U`로 대상만 확인한다. 병합과 리베이스를 임의로 바꾸지 않는다.
- 커밋은 요청한 파일만 `git add -- 경로`로 지정한다. 기존 스테이징이 섞이면 보호하고 범위를 좁힌다. 커밋 후 `git show --stat -1`과 상태를 대조한다.
- 원격 동기화는 fetch 후 차이를 확인하고 가능한 경우 `git pull --ff-only`를 사용한다. push는 대상과 요청을 확인하고 원격 브랜치의 해시를 검증한다. 강제 푸시, reset --hard, clean, 작업 덮어쓰기는 별도 명시 없이 하지 않는다.
