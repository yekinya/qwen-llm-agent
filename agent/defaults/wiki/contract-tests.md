---
category: code.inheritance
type: example
language: python
aliases: [liskov, LSP, 다형성, 계약 테스트, 검증, 회귀]
tags: [코딩, 패턴]
---
# 하위 타입 치환과 상속 계약 테스트
부모 타입의 호출자가 기대하는 입력, 반환, 예외, 부작용을 하나의 테스트로 만든다. 구현별 생성 함수만 바꿔 같은 검사를 수행한다.

```python
def check_store(make_store):
    store = make_store({"id": ""})
    assert store.read(" id ") == ""
    assert store.read("missing") is None
    try:
        store.read("  ")
    except ValueError:
        return
    raise AssertionError("blank key accepted")
```
[[python-abc]] 예제에 `check_store(MemoryStore)`를 쓴다. 새 구현이 입력을 더 좁게 받거나 예외를 바꾸면 호출자 계약부터 고친다.
