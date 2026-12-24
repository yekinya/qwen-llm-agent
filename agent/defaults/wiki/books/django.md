---
category: code.books
type: reference
tags: [Django 장고, django]
---
# Django 장고 · 이론과 실습

## 1 · 요청과 폼

표현 계층의 정제된 입력을 모델 변경에 필요한 필드만으로 변환한다. 접근 가능한 대상의 범위를 먼저 적용한다.

실습 · 다른 사용자의 대상과 허용되지 않은 필드를 넣어 변경 거절을 확인한다.

참조 · qwen knowledge library search django forms validation

## 2 · 목록 쿼리

단일 관계 조인과 다중 관계 선조회의 결과 크기를 비교한다. 템플릿 반복 중 추가 질의를 찾는다.

실습 · 행 수를 두 배로 늘려 질의 수와 응답 시간을 측정한다.

참조 · qwen knowledge library search django select_related prefetch_related

## 3 · 원자성과 후속 작업

같이 실패해야 할 저장을 묶고 커밋 뒤 통지가 필요한 작업을 분리한다. 통지 실패와 재시도를 설계한다.

실습 · 롤백 후 후속 작업이 시작되지 않고 재실행 시 중복이 없는지 본다.

참조 · qwen knowledge library search django transactions on_commit
