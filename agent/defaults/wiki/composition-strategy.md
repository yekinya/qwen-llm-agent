---
category: code.inheritance
type: example
language: typescript
aliases: [strategy, composition, 위임, 전략 패턴, typescript, 의존성 주입]
tags: [코딩, 패턴]
---
# 상속 대신 합성으로 동작 교체
객체 종류보다 계산 정책이 독립적으로 바뀌면 작은 함수나 인터페이스를 주입한다. 상속 계층을 늘리기 전에 바뀌는 축과 상태 소유자를 적는다.

```ts
type Score = (x: number) => number
class Evaluator {
  constructor(private readonly score: Score) {}
  evaluate(xs: readonly number[]) {
    return xs.map(x => this.score(x))
  }
}
```
같은 입력에 항등 함수와 제곱 함수를 주입해 결과와 원본 불변을 비교한다. 공통 단계가 더 중요하면 [[typescript-template]]을 본다.
