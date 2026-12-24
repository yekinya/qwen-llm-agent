---
category: code.implementation
type: example
language: javascript
tags: [자바스크립트, JavaScript, 이벤트, 비동기]
---
# JavaScript · 이벤트와 비동기 제어

## events

**동적 목록과 수명.** 아이콘 클릭도 버튼 동작으로 연결한다. 다시 그리는 행마다 리스너를 붙이지 않는다. 화면 해제 시 제거 가능한 정리 함수를 반환한다.
```js
export function wire(root, select) {
  function onClick(e) {
    if (!(e.target instanceof Element)) return
    const item = e.target.closest('button[data-id]')
    if (item && root.contains(item)) select(item.dataset.id)
  }
  root.addEventListener('click', onClick)
  return () => root.removeEventListener('click', onClick)
}
```
재장착 후 한 번의 입력에 한 번만 호출되는지 검사한다.

## fetch

**늦은 응답 격리.** 입력 변경 시 이전 요청을 취소하고 새 세대 번호를 발급한다. 성공·오류·finally의 상태 변경 전에 현재 세대인지 비교한다. 취소와 시간 초과, HTTP 실패와 JSON 해석 실패를 구분한다. 독립 요청의 부분 성공이 유효하면 Promise.allSettled로 실패한 항목만 표시한다.

## values

**값과 참조.** 빈 문자열, false, 0이 정상이라면 기본값은 ??로 처리한다. 배열의 sort는 원본을 바꾸므로 공유 자료를 복사한 뒤 정렬한다. 중첩 객체는 전개 연산으로도 공유된다. 날짜와 금액은 표시 문자열을 직접 비교하지 않는다. 큰 정수 식별자는 JSON 숫자로 정밀도가 사라지기 전에 문자열 계약을 정한다.

## modules

**모듈 경계.** 실행 환경과 package.json의 type, exports, 테스트 환경을 확인한다. import 시 네트워크와 전역 상태 변경을 시작하지 말고 초기화와 해제를 명시한다. 브라우저 전용 객체는 서버 렌더링 경로에서 분리한다. 순환 import가 있으면 공통 정책을 독립 모듈로 옮긴다.
