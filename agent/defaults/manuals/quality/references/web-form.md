## 조회 예시 · 실제 조회가 있을 때만
```html
<form role="search">
  <label for="term">상품명</label>
  <input id="term" name="q" type="search">
  <button type="submit">조회</button>
</form>
<p role="status"></p>
```
제출 한 경로로 처리하고 결과 건수와 오류를 알린다. 이전 요청이 새 결과를 덮지 않게 한다. 표는 caption과 th scope를 사용한다. 검색·정렬·페이지 변경 후 선택과 상세의 일치를 확인한다.
