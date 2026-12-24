---
category: web.common
type: example
tags: [CSS, 그리드, 레이아웃, 반응형]
---
# CSS · 콘텐츠가 버티는 배치

## grid

**남은 폭과 최소 콘텐츠 크기.** 패널 안의 긴 ID나 표가 전체 페이지 폭을 밀면 부모 트랙과 자식의 자동 최소 너비를 함께 본다.
```css
.layout { display:grid; grid-template-columns:16rem minmax(0,1fr);
          gap:clamp(.75rem,2vw,2rem) }
.layout > main { min-inline-size:0 }
.results { overflow-x:auto }

@media (max-width:48rem) {
  .layout { grid-template-columns:1fr }
}
```
분기점은 실제 콘텐츠가 충돌하는 폭에서 정한다. 본문 overflow를 숨겨 잘림을 가리지 않는다.

## cascade

**우선순위를 추적한다.** 개발자 도구에서 계산값과 덮어쓴 선언을 확인한다. 기본값, 테마, 구성 요소와 유틸리티의 레이어 순서를 명시한다. 레이어가 없는 기존 선언과 우선순위 차이를 확인한다. 재사용 요소는 낮은 선택자 명시도로 유지하고 !important 추가 전에 원인을 제거한다.

## type

**읽을 수 있는 행 길이.** 본문 폭은 글자 수 기준으로 제한하고 제목은 clamp에 rem 기반 최솟값을 둔다. 긴 한국어와 혼합 영문, 확대 200%, 대체 글꼴에서 줄바꿈과 버튼 높이를 확인한다. 긴 식별자는 국소적으로 줄바꿈을 허용한다. 같은 자리 숫자는 tabular-nums 지원 여부를 본다.

## motion

**움직임과 복구.** 지연 없이 입력에 반응하게 하고 자주 변하는 움직임은 transform과 opacity부터 검토한다. 크기 변경이 필요한 경우 배치 비용을 측정한다. prefers-reduced-motion에서는 동작이 없어도 최종 상태와 기능이 보여야 한다. 포커스 표시를 가리는 sticky 요소와 스크롤 컨테이너를 검사한다.
