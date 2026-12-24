---
category: code.books
type: reference
tags: [Java 자바, openjdk]
---
# Java 자바 · 이론과 실습

## 1 · 값과 동등성

참조 동일성, 값 동등성, 정렬 순서의 목적을 나눈다. 동등한 키가 같은 해시를 갖게 하고 삽입 후 비교에 쓰는 필드를 바꾸지 않는다.

실습 · 같은 업무 ID의 두 개체를 집합과 정렬 집합에 각각 넣고 개수가 달라지는 이유를 설명한다.

참조 · qwen knowledge library search openjdk Object equals hashCode

## 2 · 수치와 반올림

이진 부동소수점의 근삿값과 십진 표현을 구분한다. 원문에서 직접 변환하고 통화·단위에 따른 정밀도와 반올림 시점을 계약에 둔다.

실습 · 1.0, 1.00, 1.005를 비교하고 항목별 반올림과 합산 후 반올림의 차이를 고정한다.

참조 · qwen knowledge library search openjdk BigDecimal setScale

## 3 · 제네릭과 컬렉션

읽어 오는 생산자와 쓰는 소비자의 타입 관계를 분리한다. 원시 타입을 섞으면 읽을 때까지 오류가 늦춰진다.

실습 · 상위 타입 목록으로 하위 타입 원소를 복사하는 메서드를 만들고 역방향 오류를 컴파일로 확인한다.

참조 · qwen knowledge library search openjdk Collections copy

## 4 · 해시와 정렬 비용

조회·순회·정렬·삽입 순서 요구를 구별한다. 순서가 계약이면 우연한 해시 순회를 노출하지 않는다.

실습 · 같은 데이터의 입력 순서를 바꿔 응답을 비교하고 중복 키의 보존·교체 정책을 확인한다.

참조 · qwen knowledge library search openjdk HashMap

## 5 · 불변식과 조합

값 객체 생성 시 유효성을 검사한다. record의 필드가 변경 가능한 목록이면 방어 복사가 필요하다. 역할 교체는 합성을 먼저 검토한다.

실습 · 원래 목록을 수정해도 생성된 주문 합계가 유지되는지 본다. 상속을 사용했다면 같은 계약 시험을 하위형마다 실행한다.

참조 · qwen knowledge library search openjdk Record

## 6 · 예외와 수명

자원 소유자를 정하고 획득에 성공한 순서의 역순으로 해제한다. 본문 실패와 정리 실패가 함께 나면 최초 원인을 보존한다.

실습 · 두 자원의 닫기 순서를 기록하고 예외가 발생해도 남은 자원이 닫히는지 검사한다.

참조 · qwen knowledge library search openjdk AutoCloseable

## 7 · 스트림과 수집

지연 처리와 최종 연산을 구분한다. 병렬로 묶여도 항등원과 결합법칙을 만족해야 한다. 외부 목록 수정을 중간 연산에 넣지 않는다.

실습 · 빈 입력과 순서를 바꾼 입력에 합산기를 적용해 순차·병렬 값과 중복 처리 정책을 비교한다.

참조 · qwen knowledge library search openjdk Stream reduce

## 8 · 파일 및 문자 인코딩

바이트와 문자의 변환 경계를 고정하고 파일 크기에 맞춰 스트리밍한다. 파일을 호출자에게 빌려 줄지 직접 닫을지 명시한다.

실습 · UTF-8 한글과 잘못된 바이트, 중간 중단을 넣어 오류 위치와 자원 해제를 확인한다.

참조 · qwen knowledge library search openjdk Files newBufferedReader

## 9 · 시간과 동시성

작업 기한, 완료 통지, 실제 자원 취소는 별개다. 상태 변경이 여러 스레드에서 겹치면 불변식을 지킬 임계 구역을 먼저 찾는다.

실습 · 두 요청을 같은 시점에 시작하고 하나를 지연시켜 중복 저장·늦은 응답·예외 전파를 관찰한다.

참조 · qwen knowledge library search openjdk CompletableFuture

## 10 · 통합 실습과 성능

제한된 실행기에서 파일별 검증과 집계를 분리하고 결과 순서를 안정화한다. 처리량과 최악 지연, 최대 메모리를 같은 자료로 잰다.

실습 · 유효 자료 98건과 거절 2건을 처리하고 재실행 시 중복 효과가 없으며 종료 후 작업 스레드가 남지 않게 한다.

참조 · qwen knowledge library search openjdk java.util.concurrent ExecutorService
