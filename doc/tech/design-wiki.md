# 시각 디자인 위키

디자인은 **누가 무엇을 판단하거나 실행하는가**와 **어떤 매체에서 보는가**를 각각 고른다. 업무용 웹의 정렬 규칙이 홍보용 카탈로그에 섞이거나, 인쇄물에 호버 동작이 필수 조건이 되는 일을 줄인다. [위키 사용법](wiki-library.md)과 [기존 웹 시안 유형](web-design.md)을 함께 참고한다.

## 레퍼런스에서 얻은 원칙

제공된 세 화면에서 로그인은 브랜드와 입력의 비중, 관리 화면은 위치와 선택 상태, 통계 화면은 수치·추이·원자료의 연결이 핵심이다. 특정 기업명이나 색상값을 공통 규칙으로 고정하지 않는다. 표 끝이 잘리거나 툴팁이 제목을 덮는 모습까지 따라 하지 않는다.

| 매체 | 금융·공공·업무용 | 소비자·상용 |
|---|---|---|
| [웹 공통](../../agent/defaults/wiki/standards/design-web.md) | [조회·확정·감사](../../agent/defaults/wiki/standards/design-web-business.md). 위치와 기준 시각, 필터와 선택행, 오류와 권한을 우선한다. | [브랜드·사용·구매](../../agent/defaults/wiki/standards/design-web-consumer.md). 피사체와 행동 하나를 강조하고 조건과 비용을 쉽게 찾게 한다. |
| [PDF 공통](../../agent/defaults/wiki/standards/design-pdf.md) | [경영 보고서](../../agent/defaults/wiki/standards/design-pdf-business.md). 결론과 근거를 한 쪽에서 연결하고 부록까지 추적한다. | [소개서·카탈로그](../../agent/defaults/wiki/standards/design-pdf-consumer.md). 사용 장면과 세부 비교를 번갈아 보여 주고 한 쪽씩 봐도 의미를 남긴다. |
| [차트 공통](../../agent/defaults/wiki/standards/design-chart.md) | [운영 지표](../../agent/defaults/wiki/standards/design-chart-business.md). 동일 기준·이상치·한도·상세 내역을 대조한다. | [생활 통계](../../agent/defaults/wiki/standards/design-chart-consumer.md). 비교 기간과 변화 하나를 쉬운 말로 전달한다. |

공통 설정은 [위계와 여백](../../agent/defaults/wiki/standards/design-foundation.md), [색과 대비](../../agent/defaults/wiki/standards/design-color.md), [한글·숫자 조판](../../agent/defaults/wiki/standards/design-type.md)에서 시작한다. 수치는 시안의 출발점이다. 디자인 시스템, 독자, 출력 조건에 맞춰 측정 후 조정한다.

## 한 가지 자료로 세 매체를 검수하기

예시 자료는 이번 달 120건 중 지연 9건, 전월 100건 중 10건이다. 지연율은 10%에서 7.5%로 2.5%p 낮아졌다. 처리량과 지연율은 의미가 달라 같은 수치축에 놓지 않는다.

1. **관리 웹**에서는 상단에 집계 기준과 범위, 가운데에 지연 9건과 전월 대비, 아래에 대상 목록을 둔다. 숫자를 눌러 연 목록도 정확히 9건이어야 한다. 기간을 바꿀 때 상세와 내보내기 값까지 대조한다.
2. **PDF**에서는 첫 쪽에 판단과 분모를 함께 둔다. 수치의 오른쪽 끝과 표의 단위를 맞추고, 작은 주석 하나에 핵심 조건을 몰아넣지 않는다. 인쇄 후 흑백으로도 두 기간을 구분할 수 있어야 한다.
3. **통계 차트**에서는 두 기간의 지연율을 같은 0 기준선에서 비교한다. 두 달만 놓고 장기 추세처럼 표현하지 않는다. 자료가 한 달 더 늘면 시계열로 보여 줄 이유가 생겼는지 다시 판단한다.
4. **소비자용 요약**에서는 ‘이번 달에는 120건 중 9건이 늦었습니다’처럼 익숙한 단위와 비교 시점을 먼저 쓴다. 원인 자료 없이 서비스 개선 효과로 단정하지 않는다. 대표색 한 곳으로 결과를 강조하고 장식 도형의 크기에 수량 의미를 겹치지 않는다.

## 시안 검토와 출처

- 크기와 시각적 위계, 균형, 근접성은 [Nielsen Norman Group의 시각 디자인 원리](https://www.nngroup.com/articles/principles-visual-design/)에서 참고했다. 요소 사이의 관계를 먼저 정하고 [USWDS 간격 체계](https://designsystem.digital.gov/design-tokens/spacing-units/)처럼 반복 가능한 간격으로 옮긴다. 4·8 단위를 모든 지면에 강제하지 않는다.
- 업무용 표의 밀도와 도구 위치는 [IBM Carbon 데이터 표](https://carbondesignsystem.com/components/data-table/usage/)를 참고했다. 소비자 화면에서는 [Baymard의 첫 배너 사용성 연구](https://baymard.com/blog/homepage-carousel)를 참고해 다음 장면을 보지 않아도 중요한 조건을 알 수 있게 한다.
- 색의 용도와 명도는 [Carbon의 시각화 팔레트](https://carbondesignsystem.com/data-visualization/color-palettes/)와 [Datawrapper의 배색 방법](https://www.datawrapper.de/blog/beautifulcolors)을 참고한다. 먼저 중립 명도와 강조점을 결정하고, 범주·크기·기준점 양쪽의 차이에 맞는 색 체계를 선택한다.
- 차트의 기준선은 [영국 통계청의 축과 격자선 가이드](https://service-manual.ons.gov.uk/data-visualisation/guidance/axes-and-gridlines)를 따른다. 기준선에서 뻗는 막대와 채운 영역은 0을 포함한다. 선그래프의 좁은 범위는 의미와 축 표기를 함께 검토한다.
- 웹 검수에서는 [글자 대비](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html), [비문자 대비](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html), [조작 대상 크기](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)의 적용 조건과 예외를 확인한다. [상호작용 애니메이션](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html)은 동작 감소 환경에서도 과업이 가능한지 확인한다. 이 일부 검사만으로 전체 접근성 준수를 선언하지 않는다.
- [GOV.UK 문서 발행 가이드](https://www.gov.uk/guidance/publishing-accessible-documents), W3C [PDF 읽기·탭 순서](https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF3)와 [제목 태그](https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF9)를 참고했다. 저장 후 지면 이미지를 확인하는 검사와 문서 구조·읽기 순서 검사를 나눈다.

## 분류를 확장하는 방법

1. `agent/defaults/wiki/standards`에 한 문서가 한 주제를 다루도록 만든다. 제목 아래 `##`마다 상황과 구체적 교정 방법, 합격을 확인할 관찰 한 가지를 함께 적는다.
2. 디자인 문서는 `category`에 `design.web`, `design.pdf`, `design.chart` 또는 공통 분류를 넣고 `medium`은 `web/pdf/chart/all` 중 하나, `audience`는 `business/consumer/all` 중 하나로 표시한다. 규칙 파일 이름은 `design-매체-독자.md` 형식이며 공통은 마지막 독자를 생략한다.
3. [분류 목록](../../agent/knowledge/taxonomy.mjs), [선정 규칙](../../agent/knowledge/standards.mjs), [매체 판정](../../agent/defaults/manuals/curriculum.mjs)과 [회귀 테스트](../../agent/tests/knowledge/curriculum.test.mjs)를 함께 관리한다. 요청에 분명한 독자 단서가 없으면 중립 규칙을 우선한다.
4. `qwen knowledge index` 후 `qwen knowledge guide '금융권 PDF 보고서 통계차트 디자인'`처럼 요청을 바꿔 반대 독자의 규칙과 불필요한 웹 작업이 섞이지 않는지 확인한다. 실제 미감 평가는 동일 콘텐츠와 크기로 결과를 렌더링해서 수행한다.
