---
category: code.inheritance
type: example
language: python
aliases: [python, 파이썬, abc, 추상 메서드, 다형성, 하위 클래스]
tags: [코딩, 패턴]
---
# Python 추상 클래스 상속과 구현
외부 저장 방식이 바뀌어도 호출자가 같은 키 규칙과 누락 처리에 의존할 때 쓴다.

```python
from __future__ import annotations
from abc import ABC, abstractmethod

class Store(ABC):
    def read(self, key: str) -> str | None:
        if not key.strip():
            raise ValueError("blank key")
        return self._load(key.strip())

    @abstractmethod
    def _load(self, key: str) -> str | None:
        ...

class MemoryStore(Store):
    def __init__(self, data: dict[str, str]):
        self._data = dict(data)

    def _load(self, key: str) -> str | None:
        return self._data.get(key)
```
빈 문자열 값과 없는 키의 None을 구별한다. 각 구현에 [[contract-tests]]를 적용한다.
