---
category: code.inheritance
type: example
language: typescript
aliases: [typescript, ts, 추상 클래스, 공통 로직, override, 재정의, hook]
tags: [코딩, 패턴]
---
# TypeScript 템플릿 메서드와 상속
처리 순서와 불변 조건을 부모가 소유하고 한 단계만 바뀔 때 쓴다. 파생 클래스는 변환 단계만 구현한다. TypeScript는 메서드 재정의를 봉인하지 않으므로 공개 진입점의 계약은 테스트로 지킨다.

```ts
abstract class Importer<T> {
  parse(raw: string): T {
    const value = raw.trim()
    if (!value) throw new Error("empty input")
    return this.decode(value)
  }
  protected abstract decode(value: string): T
}

class Tags extends Importer<string[]> {
  protected override decode(value: string) {
    return value.split(",").map(tag => tag.trim())
  }
}
```
공백 입력은 변환 전에 실패하고 `new Tags().parse("a, b")`는 두 값을 반환해야 한다. 호출자가 알고리즘을 바꾸면 [[composition-strategy]]를 검토한다.
