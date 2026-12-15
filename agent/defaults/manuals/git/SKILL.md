---
name: git
description: Git의 작업 트리 검사, 브랜치 전환, 변경 기록과 안전한 동기화에 사용한다.
---

# Git
- 먼저 `git rev-parse --show-toplevel`로 대상 저장소를 확인한다. 저장소가 없으면 기존 폴더를 임의로 초기화하지 않는다. 상태 조회는 `git status --short --branch`로 끝낸다.
- 변경 검토는 `git diff --stat`, `git diff --cached`, `git log -5 --oneline`으로 작업 트리와 스테이징을 구분한다. 인증 오류는 원격 이름, HTTPS 또는 SSH 방식과 권한을 분리해서 보고한다. URL에 포함된 자격 증명은 노출하지 않는다.
- 브랜치는 `git branch -vv`로 확인한다. 새 브랜치는 `git switch -c 이름`, 기존 브랜치는 `git switch 이름`을 사용한다. 충돌 시 `git diff --name-only --diff-filter=U`로 대상만 확인한다. 병합과 리베이스를 임의로 바꾸지 않는다.
- 커밋은 요청한 파일만 `git add -- 경로`로 지정한다. 기존 스테이징이 섞이면 보호하고 범위를 좁힌다. 커밋 후 `git show --stat -1`과 상태를 대조한다.
- 원격 동기화는 fetch 후 차이를 확인하고 가능한 경우 `git pull --ff-only`를 사용한다. push는 대상과 요청을 확인하고 원격 브랜치의 해시를 검증한다. 강제 푸시, reset --hard, clean, 작업 덮어쓰기는 별도 명시 없이 하지 않는다.
