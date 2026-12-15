---
name: node
description: Node.js와 JavaScript 패키지의 버전 선택, 설치 범위, 실행과 테스트를 안내한다.
---

# Node.js와 패키지
- `command -v node`, `node --version`과 package.json의 engines, packageManager, scripts, .nvmrc를 대조한다. package-lock.json, pnpm-lock.yaml, yarn.lock, bun.lock 중 프로젝트가 선택한 도구를 유지한다.
- 기존 의존성 복원과 새 패키지 추가를 구분한다. 요청에 필요한 경우만 설치한다. npm ci는 잠금 파일 일치를 요구하고 기존 node_modules를 지운다. npm install은 잠금 파일을 갱신할 수 있다. 스크립트를 끄고 설치했다면 빌드 단계 누락 여부를 확인한다.
- 개발용은 devDependencies, 앱 실행용은 dependencies에 둔다. 로컬 CLI는 node_modules/.bin 또는 기존 scripts로 실행한다. npx는 다운로드가 일어날 수 있다. 임의의 전역 설치는 피한다.
- 설치 후 실제 패키지와 버전을 확인하고 요청된 실행 또는 테스트를 직접 수행한다. `npm test | tail`처럼 종료 코드를 가리지 않는다. 테스트 실패를 의존성 누락으로 추정하지 않는다.
