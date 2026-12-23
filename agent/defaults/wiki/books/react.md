---
category: code.books
type: reference
tags: [React 리액트, react]
---
# React 리액트 · 이론과 실습

## 1 · 렌더링과 소유권

최소 상태를 소유할 공통 부모를 정하고 계산 가능한 값은 렌더링에서 도출한다. props를 다시 상태로 복제하지 않는다.

실습 · 필터와 원본 목록이 연속 변경되어도 합계와 보이는 행이 같은지 본다.

참조 · qwen knowledge library search react Managing State

## 2 · 상태 보존과 키

같은 위치의 컴포넌트가 어떤 신원을 의미하는지 정한다. 편집 가능한 목록은 행 번호 대신 안정된 키를 쓴다.

실습 · 두 번째 행을 편집한 뒤 정렬·삭제하고 입력이 원래 항목에 남는지 검사한다.

참조 · qwen knowledge library search react Preserving and Resetting State

## 3 · 이펙트와 외부 동기화

구독과 요청의 수명은 시작과 정리를 한 쌍으로 관리한다. 사용자 행동으로 한 번 일어날 제출은 이벤트 핸들러에 둔다.

실습 · 개발 환경 재마운트와 늦은 이전 응답에서 중복 구독과 최신 상태 덮어쓰기가 없는지 확인한다.

참조 · qwen knowledge library search react useEffect

## 4 · 성능과 오류 복구

렌더링 비용과 네트워크 대기 시간을 따로 측정한다. 다시 그리는 원인을 확인하고 필요한 경계에만 메모화를 둔다.

실습 · 느린 하위 트리를 측정하고 개선 전후 같은 입력의 시간과 결과를 비교한다.

참조 · qwen knowledge library search react Profiler
