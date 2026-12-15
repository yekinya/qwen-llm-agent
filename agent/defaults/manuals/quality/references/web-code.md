## 웹 코드 골격
기존 스택을 유지한다. 페이지는 상태, 구성 요소는 표시와 이벤트, 데이터 함수는 요청·변환을 맡는다. 반복·독립 변경이 생길 때 분리한다. 파생 값은 원본에서 계산한다. 로딩·빈 결과·오류와 재시도·성공을 구분한다.

```css
.page { --gap: clamp(1rem, 3vw, 2rem); padding: var(--gap); }
.page > * { min-inline-size: 0; }
.page img { max-inline-size: 100%; block-size: auto; }
.page form { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
.page input { min-inline-size: 0; flex: 1 1 12rem; }
.page :focus-visible { outline: 3px solid currentColor; outline-offset: 3px; }
```

색·크기·간격은 기존 토큰과 연결한다. 포커스 선은 양쪽 배경에서 검증한다. 이동은 링크, 동작은 버튼을 쓴다. [폼](web-form.md)과 [미디어](web-media.md)는 필요한 부분만 응용한다. 대표 행동 한 건과 실패·복구 한 건부터 테스트한다.
