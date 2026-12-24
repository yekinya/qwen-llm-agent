---
category: code.inheritance
type: example
language: java
aliases: [java, 자바, extends, abstract, protected, override, 재정의]
tags: [코딩, 패턴]
---
# Java 상속과 final 템플릿 메서드
생성자에서 재정의 가능한 메서드를 호출하지 않는다. 공통 검증과 반환 형식은 final 진입점에서 관리한다.

```java
abstract class Encoder {
    public final String encode(String input) {
        if (input == null || input.isBlank())
            throw new IllegalArgumentException("empty");
        return format(input.strip());
    }
    protected abstract String format(String value);
}

final class LowerCaseEncoder extends Encoder {
    @Override protected String format(String value) {
        return value.toLowerCase(java.util.Locale.ROOT);
    }
}
```
Java 11 이상. 부모 타입으로 호출해 공백 거부와 앞뒤 공백 제거를 확인한다. [[contract-tests]]
