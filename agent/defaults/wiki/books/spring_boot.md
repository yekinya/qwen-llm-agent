---
category: code.books
type: reference
tags: [Spring Boot 스프링 부트, spring_boot]
---
# Spring Boot 스프링 부트 · 이론과 실습

## 1 · 시작과 구성

활성 프로필과 설정의 우선순위를 확인한다. 필수값은 시작 시점에 검증하고 비밀값은 로그로 출력하지 않는다.

실습 · 개발·시험 설정과 필수값 누락으로 기동해 누락된 이름만 진단에 남는지 본다.

참조 · qwen knowledge library search spring_boot Externalized Configuration

## 2 · 의존성 주입과 모듈

구현 선택은 조립 지점에 두고 필수 의존을 생성 시 명시한다. 자동 구성 조건과 수동 등록의 충돌을 추적한다.

실습 · 어댑터가 없는 환경과 대체 구현을 등록한 환경에서 빈 선택과 코어 동작을 확인한다.

참조 · qwen knowledge library search spring_boot Auto-configuration

## 3 · MVC 요청과 업무 규칙

컨트롤러는 입력 검증과 결과 매핑, 유스케이스는 주체와 변경 순서, 도메인은 상태 전이를 담당한다. 저장 개체를 응답에 직접 노출하지 않는다.

실습 · 형식 오류, 권한 거절, 동시 변경 충돌, 정상 응답을 각각 검사해 쓰기 횟수를 확인한다.

참조 · qwen knowledge library search spring_boot Spring MVC

## 4 · 영속성과 트랜잭션

변경 원자성과 지연 로딩 범위를 정한다. 목록의 행마다 조회가 추가되는지 쿼리 수를 관찰한다. 트랜잭션 적용 경계는 실제 런타임에서 확인한다.

실습 · 두 번째 저장을 실패시켜 롤백을 확인하고 목록 1건과 50건에서 실행한 쿼리 수를 비교한다.

참조 · qwen knowledge library search spring_boot JPA

## 5 · 테스트와 운영

순수 정책, 웹 경계, 실제 저장소와 결합한 검증을 나눈다. 전체 기동 검사는 대표 경로에 한정한다.

실습 · 같은 거절 입력을 각 경계에서 시험하고 외부 연결이 끊어진 경우 상태 진단을 확인한다.

참조 · qwen knowledge library search spring_boot Testing Spring Boot Applications
