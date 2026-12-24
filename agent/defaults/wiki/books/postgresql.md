---
category: code.books
type: reference
tags: [PostgreSQL SQL, postgresql]
---
# PostgreSQL SQL · 이론과 실습

## 1 · 제약과 트랜잭션

애플리케이션의 선조회만으로 경쟁을 막지 않는다. 고유 제약과 업무 변경 단위를 정의한다.

실습 · 두 연결에서 같은 키를 동시에 쓰고 성공 수와 실패 후 복구를 확인한다.

참조 · qwen knowledge library search postgresql transaction isolation

## 2 · 실행 계획

조건의 선택도와 예상 행 수, 실제 접근 경로를 확인한다. 실행을 동반하는 분석은 격리된 자료에서 한다.

실습 · 인덱스 전후 같은 입력 분포로 읽기 비용과 쓰기 비용을 비교한다.

참조 · qwen knowledge library search postgresql EXPLAIN
