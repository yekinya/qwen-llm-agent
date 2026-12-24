---
category: code.books
type: reference
tags: [Python 파이썬, python]
---
# Python 파이썬 · 이론과 실습

## 1 · 가변성과 이름 바인딩

대입은 참조를 공유한다. 얕은 복사는 중첩 상태를 공유하며 가변 기본 인자는 호출 사이에 남는다.

실습 · 두 인스턴스의 목록을 각각 수정하고 원본까지 바뀌는 위치를 찾아 생성 시점을 고친다.

참조 · qwen knowledge library search python copy deepcopy

## 2 · 이터레이터와 지연 처리

반복 가능한 객체와 한 번 소비되는 이터레이터를 구분한다. 무한 입력에는 종료 조건과 역압을 둔다.

실습 · 100만 행을 일정한 크기로 나눠 합계를 구하고 마지막 불완전 묶음과 빈 입력을 확인한다.

참조 · qwen knowledge library search python itertools

## 3 · 자료 모델과 타입 힌트

타입 표기는 경계 검증을 대신하지 않는다. dataclass에는 기본값 생성과 제약, 비교 대상 필드만 둔다.

실습 · 정수 필드에 True, 음수, 너무 큰 값, 누락을 넣고 거절 결과를 확인한다.

참조 · qwen knowledge library search python dataclasses

## 4 · 문맥 관리자와 예외

with 범위를 누가 소유하는지 정한다. 오류를 변환할 때 원인과 입력 위치를 유지하고 정리 코드에서 반환해 오류를 삼키지 않는다.

실습 · 파일 중간에 잘못된 행을 넣고 해당 행 번호, 원래 오류, 닫힌 파일을 확인한다.

참조 · qwen knowledge library search python contextlib

## 5 · 텍스트와 파일

파일 경로와 현재 작업 디렉터리를 구분한다. 인코딩·개행·심볼릭 링크 정책을 명시한다.

실습 · 한글·공백·숨김 경로와 비어 있는 파일을 서로 다른 현재 디렉터리에서 처리한다.

참조 · qwen knowledge library search python pathlib Path

## 6 · 모듈과 패키징

사용 중인 인터프리터, 패키지 설치 위치, 실행 모듈을 하나의 환경으로 맞춘다. import 단계에는 실행 부작용을 두지 않는다.

실습 · 빈 환경에서 패키지를 설치한 뒤 저장소 밖에서 모듈을 실행해 개발 폴더에만 있는 의존을 찾는다.

참조 · qwen knowledge library search python venv

## 7 · 비동기와 취소

작업 수와 동시 연결 수를 제한한다. 한 작업이 실패하면 함께 취소할 범위와 독립적으로 끝낼 범위를 나눈다.

실습 · 늦은 요청, 예외, 사용자 취소를 주입하고 닫히지 않은 작업과 중복 쓰기가 없는지 확인한다.

참조 · qwen knowledge library search python asyncio TaskGroup

## 8 · 프로세스와 종료 상태

실행 인자는 목록으로 전달하고 기한·종료 상태·표준 오류를 구분한다. 입력 문자열을 셸로 해석하지 않는다.

실습 · 공백과 특수문자가 있는 단일 인자, 실패 코드, 기한 초과를 재현하고 로그에 민감한 값이 남지 않게 한다.

참조 · qwen knowledge library search python subprocess run

## 9 · 시험과 측정

출력 계약을 검사하고 외부 효과만 대역으로 바꾼다. 실행 시간 비교는 같은 입력과 반복 조건으로 한다.

실습 · 시간 의존 자료 수집기를 가짜 시계와 임시 디렉터리로 시험한 뒤 실제 파일 한 건으로 다시 검증한다.

참조 · qwen knowledge library search python unittest mock
