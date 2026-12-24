---
category: code.implementation
type: example
language: java
tags: [Java, record, 컬렉션, 예외, 자바]
---
# Java · 타입과 서비스 경계

## value

**값 객체와 불변식.** record는 참조 대상까지 동결하지 않는다. 외부 목록을 저장할 때 방어 복사한다. 금액은 계약에 따라 통화와 소수 자릿수, 반올림 시점을 고정한다. 표현 자릿수가 달라도 같은 값인지 먼저 결정한다.
```java
import java.math.*;
record Amount(BigDecimal value) {
    Amount {
        if (value.signum() < 0) throw new IllegalArgumentException("amount");
        value = value.setScale(2, RoundingMode.UNNECESSARY);
    }
}
```
이 계약은 1.0과 1.00을 같은 자릿수로 만들며 1.001을 거부한다. 모든 통화가 두 자리라고 전제하지 않는다.

## dto

**요청 DTO와 응답 투영.** 컨트롤러는 형식과 필수 필드, 서비스는 현재 상태와 주체의 권한, 모델은 항상 성립할 제약을 확인한다. 저장 개체를 그대로 바인딩하면 수정 금지 필드까지 덮어쓸 수 있다. 요청에 없는 필드를 직접 허용 목록으로 차단한다. 응답 DTO는 필요한 필드만 변환하고 시간대와 단위를 고정한다.

## service

**협력 객체 주입.** 생성자에서 필수 포트와 Clock을 받는다. 저장·조회마다 전역 시각을 다시 읽지 말고 명령 기준 시각을 한 번 결정한다. 성공과 실패가 같은 값을 반환하면 실패를 숨기게 된다. 없는 값, 잘못된 상태, 일시적 인프라 오류의 처리 책임을 나눈다. 테스트에서는 Clock.fixed와 실패를 주입하는 저장소로 기록 횟수를 확인한다.

## collections

**컬렉션과 동일성.** 순서를 유지한 중복 제거가 필요하면 키와 충돌 정책을 명시한다. HashMap 키에 변경 가능한 필드를 넣으면 넣은 뒤 찾지 못할 수 있다. 조회 목적이면 Map, 순서와 중복을 보존하면 List, 유일성이 핵심이면 Set을 먼저 고려한다. null 허용 여부와 반환 목록 수정 가능 여부까지 계약에 넣는다.

## resource

**자원 수명과 예외.** 열어 둔 파일·스트림·JDBC 자원은 좁은 범위의 try-with-resources로 닫는다. 원인 예외를 보존하고 호출자가 조치 가능한 정보만 덧붙인다. 인터럽트를 삼키지 않는다. 병렬 실행은 풀 크기와 DB 연결 수를 비교하고 실패 취소·완료 대기를 검증한 뒤 선택한다.

## generic

**제네릭과 확장.** 읽기 전용 공급자는 `? extends T`, 값을 전달받을 대상을 `? super T`로 표현할 수 있다. 같은 컨테이너에서 양쪽 동작을 해야 하면 구체 타입을 유지한다. raw type과 unchecked cast는 경계에서만 근거를 확인한다. 정렬 전략을 바꾸려는 요구라면 계층을 늘리기 전에 Comparator 주입부터 검토한다.
