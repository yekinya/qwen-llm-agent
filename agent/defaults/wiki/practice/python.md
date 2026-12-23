---
category: code.implementation
type: example
language: python
tags: [Python, 파이썬, dataclass, 예외, asyncio]
---
# Python · 데이터와 실행 수명

## environment

**패키지 경계.** 프로젝트 Python 버전, pyproject.toml과 잠금 도구, 가상환경을 확인한다. `python -c "import sys; print(sys.executable)"`과 `python -m pip --version`으로 인터프리터를 대조한다. 패키지 안의 상대 import가 깨지면 모듈 실행 위치와 `python -m` 진입점을 확인한다. sys.path를 전역 수정하지 않는다.

## value

**생성 시 불변식 검증.** 타입 힌트는 런타임 검사를 대신하지 않는다. bool은 int의 하위형이므로 외부 정수 입력에 허용할지 명시한다.
```python
from dataclasses import dataclass

@dataclass(frozen=True)
class Page:
    limit: int
    def __post_init__(self):
        if type(self.limit) is not int or not 1 <= self.limit <= 100:
            raise ValueError("limit")
```
0, 1, 100, 101, True를 각각 검사한다. 변경 가능한 기본값은 생성자마다 새로 만든다.

## resource

**컨텍스트 관리자와 스트리밍.** 파일을 연 범위 안에서 소비한다. 줄 번호와 원인을 보존하고 원문 전체를 예외에 싣지 않는다.
```python
import json

def read_rows(path):
    with open(path, encoding="utf-8") as src:
        for n, row in enumerate(src, 1):
            try:
                yield json.loads(row)
            except json.JSONDecodeError as exc:
                raise ValueError(f"row {n}") from exc
```
일부만 읽고 중단하는 호출자는 contextlib.closing으로 생성기 종료 시점을 정한다. 빈 줄과 매우 긴 줄 정책도 정한다.

## async

**동시 실행과 취소.** 3.11 이상에서 함께 성공해야 하는 자식 작업은 TaskGroup으로 관리할 수 있다. 외부 자원 수만큼 동시성을 제한하고 전체 요청 기한을 둔다. 동기 I/O를 이벤트 루프에서 직접 실행하지 않는다. 취소 중에도 finally에서 자원을 해제하고 CancelledError를 정상 응답으로 바꾸지 않는다.

## test

**pytest 경계.** 입력별 기대값은 parametrize, 파일은 tmp_path, 외부 시각은 고정 시계로 격리한다. patch 대상은 정의 위치보다 소비자가 실제 조회하는 이름을 확인한다. 실패 테스트는 예외 타입과 변경되지 않은 저장 상태까지 본다. 배포 패키지를 다른 디렉터리에서 import해 소스 루트에서만 통과하는 오류를 찾는다.
