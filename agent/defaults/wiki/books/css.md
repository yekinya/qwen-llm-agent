---
category: code.books
type: reference
tags: [CSS 스타일시트, css]
---
# CSS 스타일시트 · 이론과 실습

## 1 · 캐스케이드와 상속

선언 출처와 중요도, 레이어, 명시도, 순서를 확인한다. 상속값과 직접 지정한 값을 구별한다.

실습 · 충돌하는 버튼 배경을 계산 스타일에서 추적하고 명시도를 올리지 않고 우선순위를 바로잡는다.

참조 · qwen knowledge library search css Cascade layers

## 2 · 박스와 최소 크기

내용·안쪽 여백·테두리·바깥 여백의 폭을 따로 계산한다. 콘텐츠가 요구하는 최소 크기가 줄어들지 않는 지점을 찾는다.

실습 · 긴 주소와 표를 넣고 문서 전체 대신 필요한 영역만 스크롤하게 한다.

참조 · qwen knowledge library search css min-width

## 3 · 플렉스 배치

주축과 교차축을 정하고 기본 크기와 남는 공간, 부족한 공간의 분배를 구별한다.

실습 · 짧은 라벨, 긴 번역, 버튼 세 개가 있는 도구 모음에서 줄바꿈 순서를 확인한다.

참조 · qwen knowledge library search css flex-basis

## 4 · 그리드와 트랙

열의 최소·최대와 자식의 내재 크기를 함께 설계한다. 시각적 재정렬과 DOM 읽기 순서가 다르지 않게 한다.

실습 · 사이드바와 본문을 구성하고 가장 긴 값에서 두 열과 한 열을 오갈 때 잘림을 점검한다.

참조 · qwen knowledge library search css grid-template-columns

## 5 · 반응형 컴포넌트

페이지 차원의 분기와 컨테이너 내부의 분기를 분리한다. 기기명 대신 내용이 충돌하는 지점을 선택한다.

실습 · 같은 카드를 좁은 사이드바와 넓은 본문에 넣고 확대해 동작을 비교한다.

참조 · qwen knowledge library search css container queries

## 6 · 타이포그래피와 유동 크기

최솟값과 최댓값을 두고 상대 단위가 확대를 반영하는지 확인한다. 행간과 자간을 서체별로 조정한다.

실습 · 한글·영문·숫자를 대체 서체로 바꾸고 제목 줄 수와 레이아웃 변화를 확인한다.

참조 · qwen knowledge library search css clamp

## 7 · 겹침과 스크롤

쌓임 맥락과 기준이 되는 상자를 찾는다. 조상에서 만든 클리핑은 큰 z-index로 해결되지 않는다.

실습 · 고정 헤더, 목록 위 메뉴, 대화상자를 함께 열고 스크롤과 포커스 가림을 조사한다.

참조 · qwen knowledge library search css stacking context

## 8 · 동작과 인쇄

기본 문서가 움직임 없이도 읽히게 한다. 화면 전환과 출력물의 정적 상태를 별도로 정한다.

실습 · 동작 감소, 고대비, 인쇄 미리보기에서 숨은 핵심 내용과 끊긴 행이 없는지 확인한다.

참조 · qwen knowledge library search css prefers-reduced-motion
