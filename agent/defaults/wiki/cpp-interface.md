---
category: code.inheritance
type: example
language: cplusplus
aliases: [cpp, c++, virtual, override, 다형성, 순수 가상 함수]
tags: [코딩, 패턴]
---
# C++ 상속과 가상 소멸자
소유권과 수명을 명시한다. 기반 포인터로 파생 객체를 소멸시키는 인터페이스에는 public virtual 소멸자를 둔다.

```cpp
#include <memory>
struct Metric {
    virtual ~Metric() = default;
    virtual double score(double x) const noexcept = 0;
};
struct Square final : Metric {
    double score(double x) const noexcept override { return x * x; }
};
inline std::unique_ptr<Metric> make_metric() {
    return std::make_unique<Square>();
}
```
C++14 이상. `make_metric()->score(3)`이 9인지 확인하고 부모를 값으로 복사해 파생 상태가 잘리지 않게 한다. [[contract-tests]]
