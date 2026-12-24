---
category: code.books
type: reference
tags: [Vue 프런트엔드, vue]
---
# Vue 프런트엔드 · 이론과 실습

## 1 · 반응성과 계산값

원본 상태, 도출 가능한 값, 외부 효과를 분리한다. 반응형 객체를 구조 분해할 때 연결이 유지되는지 확인한다.

실습 · 입력값 변경과 원본 교체 뒤 계산 결과를 비교한다.

참조 · qwen knowledge library search vue computed

## 2 · 컴포넌트 계약

부모에서 값이 내려가고 자식은 이름 있는 이벤트로 의도를 알린다. 객체 내부를 몰래 변경하지 않는다.

실습 · 저장 전 취소와 부모 갱신이 교차할 때 원본과 초안이 구분되는지 본다.

참조 · qwen knowledge library search vue props emits

## 3 · 구독과 정리

관찰 범위를 필요한 값에 한정하고 무효화 시 이전 요청을 정리한다. 화면이 사라질 때 타이머와 구독을 해제한다.

실습 · 검색어를 빠르게 바꾸고 다시 진입해 낡은 응답과 중복 호출을 검사한다.

참조 · qwen knowledge library search vue watch cleanup
