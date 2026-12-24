---
category: code.books
type: reference
tags: [Flask, flask]
---
# Flask · 이론과 실습

## 1 · 앱 생성과 요청 상태

앱 생성 시 설정과 확장을 연결하고 요청별 상태를 전역으로 공유하지 않는다.

실습 · 다른 설정의 앱 두 개를 같은 프로세스에 만들어 데이터 격리를 확인한다.

참조 · qwen knowledge library search flask application factory

## 2 · 컨텍스트와 검증

요청이 끝난 뒤 요청 객체를 참조하지 않는다. 후속 작업에 필요한 값만 넘기고 종료 시 자원을 정리한다.

실습 · 오류가 난 요청 직후 정상 요청을 보내 앞선 상태가 남지 않는지 확인한다.

참조 · qwen knowledge library search flask request context
