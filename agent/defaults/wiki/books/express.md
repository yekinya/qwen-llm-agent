---
category: code.books
type: reference
tags: [Express, express]
---
# Express · 이론과 실습

## 1 · 미들웨어 순서

본문 파싱·주체 확인·라우팅·최종 오류 응답의 순서를 명시한다. 응답 완료와 다음 처리기 위임이 중복되지 않게 한다.

실습 · 정상, 미등록 경로, 인증 누락, 거절된 비동기 처리에서 응답이 한 번만 끝나는지 본다.

참조 · qwen knowledge library search express middleware

## 2 · 오류 전달

비동기 실패 전파는 설치 버전의 동작으로 검증한다. 이미 전송된 응답에 두 번째 오류 본문을 붙이지 않는다.

실습 · 처리기 진입 전후와 스트리밍 도중의 오류를 각각 재현한다.

참조 · qwen knowledge library search express error handling
