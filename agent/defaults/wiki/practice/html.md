---
category: web.common
type: example
tags: [HTML, 시맨틱, 접근성, 폼]
---
# HTML · 구조와 사용자 입력

## form

**브라우저 기본 동작을 살린다.** 실제 label과 name을 제공하고 검증 오류는 해당 필드에 연결한다. 전송과 단순 동작의 버튼 타입을 구별한다.
```html
<form action="/search" method="get">
  <label for="term">검색어</label>
  <input id="term" name="q" required aria-describedby="help">
  <small id="help">상품명이나 품번을 입력하세요.</small>
  <button type="submit">검색</button>
  <p role="status"></p>
</form>
```
키보드 Enter, 빈 입력, 서버 거절과 재시도에서 입력과 초점 보존을 확인한다.

## structure

**문서 구조를 먼저 읽는다.** 페이지 제목, 언어, main, 주요 heading과 이름 있는 탐색 영역을 배치한다. 이동은 링크, 동작은 버튼으로 표현한다. 이미지가 전달하는 정보는 대체 텍스트로, 장식은 빈 alt로 둔다. CSS를 끈 상태에서도 DOM 순서가 독자의 읽기·탭 순서를 따르는지 본다.

## table

**비교 가능한 표.** caption에 자료와 기준 시점을 넣고 단순 열·행의 th에 scope를 준다. 복잡한 다단 헤더는 연결 관계를 확인한다. 정렬 상태는 실제 정렬 열에 표시한다. 숫자의 단위와 결측 표지를 통일하고 가로 스크롤은 표 영역 안에서만 허용한다. 필터 변경 시 건수와 페이지 번호를 함께 갱신한다.

## dialog

**대화상자.** 기본 dialog를 우선 검토한다. 열린 뒤 제목이나 첫 필드로 초점을 옮기고 Esc와 취소 후 원래 트리거로 돌려준다. 이름 없는 아이콘 버튼과 배경을 눌렀을 때 입력 손실을 검사한다. 초점과 배경 상호작용이 실제로 제한될 때만 모달 의미를 부여한다.
