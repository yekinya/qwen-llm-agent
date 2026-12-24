---
category: code.books
type: reference
tags: [JavaScript 자바스크립트, javascript]
---
# JavaScript 자바스크립트 · 이론과 실습

## 1 · 값 변환과 비교

입력 문자열을 계산 전에 변환하고 빈 문자열, NaN, 0, 누락값을 구분한다. 비교 규칙을 호출부에 드러낸다.

실습 · 입력 다섯 종류의 필터·정렬 결과와 화면 출력을 나란히 비교한다.

참조 · qwen knowledge library search javascript Equality comparisons

## 2 · 스코프와 클로저

콜백은 외부 변수 바인딩을 기억한다. 반복마다 독립적인 값이 필요한 경우와 공유 상태를 읽어야 하는 경우를 구분한다.

실습 · 콜백을 반복 등록한 뒤 나중에 호출해 각 항목이 자기 ID를 유지하는지 본다.

참조 · qwen knowledge library search javascript Closures

## 3 · 객체와 프로토타입

자체 속성과 상속된 속성을 구분한다. 데이터 복사에 따른 참조 공유와 메서드 호출의 수신자를 확인한다.

실습 · 메서드를 따로 전달하고 호출했을 때의 수신자와 중첩 객체 수정의 전파 범위를 확인한다.

참조 · qwen knowledge library search javascript Prototype chain

## 4 · 배열과 컬렉션

입력 변경 여부와 반환값을 구분한다. 숫자 정렬에는 비교 기준을 주고 동률일 때의 순서를 정한다.

실습 · 같은 목록으로 두 화면을 그린 뒤 한쪽 정렬이 원본과 다른 화면에 영향을 주지 않는지 본다.

참조 · qwen knowledge library search javascript Array sort

## 5 · 비동기와 이벤트 루프

비동기 시작·완료 순서는 다를 수 있다. 함께 실패할 작업과 독립적으로 모을 결과를 나누고 거절을 명시적으로 처리한다.

실습 · 두 응답의 완료 순서를 뒤집어 최신 선택만 화면에 반영되는지 확인한다.

참조 · qwen knowledge library search javascript Promise

## 6 · 이벤트와 수명

같은 DOM에 재진입할 때 이벤트가 중복 등록되지 않게 한다. 위임 대상과 실제 클릭 대상의 차이를 고려한다.

실습 · 버튼 내부 아이콘을 클릭한 뒤 화면을 해제하고 다시 열어 처리 횟수를 확인한다.

참조 · qwen knowledge library search javascript Functions

## 7 · 모듈과 순환

모듈 최상위에서 환경 의존 작업을 실행하지 않는다. 공유 상수와 구현이 서로를 불러오는 경우 의존 방향을 정리한다.

실습 · 모듈을 격리해 읽을 때 네트워크나 DOM이 없어도 순수 로직이 실행되는지 확인한다.

참조 · qwen knowledge library search javascript Modules

## 8 · 오류와 진단

오류를 도메인 실패로 변환할 때 첫 원인을 연결하고 실패한 단계와 입력 위치만 노출한다.

실습 · 거절된 요청과 구문이 깨진 응답을 각각 넣어 빈 목록과 오류가 구분되는지 검사한다.

참조 · qwen knowledge library search javascript Error cause
