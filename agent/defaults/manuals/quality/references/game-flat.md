## 2D 게임
- 구조. 상태(start·play·over)와 `update(dt)`·`draw()`를 나눈다. 속도는 초당 픽셀 × dt로 쓴다. 재시작은 초기 상태를 새로 만드는 함수 하나로 처리한다.
```js
let last = 0
function frame(t) {
  const dt = Math.min((t - last) / 1000, 0.05); last = t
  if (state.mode === 'play') update(dt)
  draw(); requestAnimationFrame(frame)
}
```
- 입력. keydown·keyup으로 누름 집합을 갱신하고 update에서 읽는다. `e.code`를 쓰고 방향키·스페이스의 기본 동작을 막는다. 포인터 입력도 받는다. blur에서 누름 집합을 비운다.
- 화면. 논리 해상도를 고정하고 CSS로 비율을 유지한다. devicePixelRatio만큼 캔버스 버퍼를 키운다. HUD는 플레이 영역과 겹치지 않게 둔다.
- 판정과 난이도. 충돌 범위는 보이는 형태보다 조금 작게 잡는다. 난이도는 경과 시간의 완만한 함수로 올리고 상한을 둔다. 처음 10초는 규칙을 익힐 수 있어야 한다.
- 피드백과 그래픽. 획득·피격마다 0.1~0.3초의 입자·흔들림·점멸로 응답한다. 배경은 어둡고 채도가 낮게, 주인공과 보상은 가장 밝게, 위험물은 다른 색상과 윤곽으로 구분한다. 도형에도 그라디언트·외곽선·그림자로 층을 만든다.
- 검증. `qwen browser capture . --key Space --key ArrowRight:600 --wait 1500`로 시작 → 이동 → 진행 화면을 비교한다. 점수 변화, 실패, 재시작 뒤 초기화, 탭 복귀 뒤 속도를 직접 확인한다. 통과하면 검수를 끝낸다.
