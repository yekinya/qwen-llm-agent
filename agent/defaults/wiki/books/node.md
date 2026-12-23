---
category: code.books
type: reference
tags: [Node.js 노드, node]
---
# Node.js 노드 · 이론과 실습

## 1 · 이벤트 루프와 작업 분리

CPU 작업과 입출력 대기를 구분한다. 대량 계산은 요청 처리 경로의 지연을 측정한 뒤 격리한다.

실습 · 큰 입력 처리 중에도 작은 요청이 정해진 시간 안에 응답하는지 측정한다.

참조 · qwen knowledge library search node worker_threads

## 2 · 스트림 역압

읽기와 쓰기 속도가 다를 때 버퍼가 늘어나는 위치를 찾는다. 한쪽이 끊기면 나머지 스트림의 수명도 끝낸다.

실습 · 느린 쓰기와 중간 실패를 주입해 메모리 상한과 부분 파일 노출을 확인한다.

참조 · qwen knowledge library search node stream pipeline

## 3 · 종료 순서

종료 신호를 받으면 새 요청을 멈추고 진행 중 작업을 제한 시간 동안 정리한다. 로그 전송과 연결 해제 순서를 고정한다.

실습 · 작업 도중 종료 요청을 넣어 미처리 목록과 실제 종료 상태를 대조한다.

참조 · qwen knowledge library search node process signals
