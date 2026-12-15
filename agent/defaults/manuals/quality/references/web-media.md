## 콘텐츠 예시 · 실제 경로와 문구로 교체
```html
<section aria-labelledby="series">
  <h2 id="series">흙과 불</h2>
  <img src="kiln.webp" width="1200" height="800" alt="가마에서 꺼낸 청자 세 점">
  <a href="/series/clay">제작 과정 보기</a>
</section>
```
이미지는 원본 비율로 공간을 예약하고 폭에 맞춰 줄인다. 문구를 이미지에 굽지 않는다. 기본 상태는 보이게 두고 동작은 prefers-reduced-motion이 no-preference일 때 추가한다.
