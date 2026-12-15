---
name: containers
description: Docker와 Compose의 실행 환경, 컨테이너 상태를 검사한다.
---

# 컨테이너
`docker context show`와 `docker version`으로 CLI와 데몬, 로컬과 원격을 구분한다. Compose는 `docker compose version`과 `docker compose config --quiet`로 유효성을 점검한다. 시크릿이 포함된 전체 설정을 출력하지 않는다. 실행이 요청되면 대상 서비스와 포트, 바인드 마운트를 확인하고 `docker compose ps`와 상태 검사로 준비 여부를 판단한다. 볼륨 삭제나 전체 정리는 별도 승인 없이 하지 않는다.
