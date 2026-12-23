---
category: code.implementation
type: procedure
tags: [개발 환경, 설계, 구현, 배포]
---
# 제어와 구현 · 실행 환경에서 배포까지

## baseline · 현재 동작과 변경 경계
선행 -
실무 [[practice/architecture#scope]] [[practice/delivery#baseline]]

지침과 변경 내역, 진입점, 가장 가까운 테스트를 읽는다. 기존 실패를 최소 입력으로 재현하고 실제 결과와 기준 버전을 기록한다.

산출물은 변경 허용 경로와 재현 절차다.

통과 조건은 같은 실패를 사용자 수정 손실 없이 설명하는 것이다.

미달 시 원인이 미확정이면 변경 전 환경 차이와 최초 오류부터 분리한다.

## environment · 환경과 의존성
선행 control.baseline
실무 [[practice/delivery#environment]] [[practice/python#environment]] [[practice/shell#safety]]

루트와 하위 모듈의 잠금 파일, 런타임 버전, 빌드 래퍼, CI를 맞춘다. 누락된 필수 항목만 프로젝트 방식으로 복원한다.

산출물은 실행 위치·버전·기준 명령 기록이다.

통과 조건은 설치 없이도 가능한 검사와 설치 뒤 실제 실행 결과가 구별되는 것이다.

미달 시 전역 버전을 바꾸지 말고 경로·버전·잠금 불일치부터 해결한다.

## boundary · 아키텍처와 유스케이스
선행 model.contract control.baseline
실무 [[practice/architecture#boundary]] [[practice/architecture#contract]] [[practice/java#service]]

사용자 명령 하나가 진입점에서 정책, 저장, 응답까지 흐르는 경로를 그린다. 외부 통신과 시간은 교체 가능한 경계로 제한한다.

산출물은 호출 순서와 실패 책임, 변경 대상이다.

통과 조건은 도메인 계산을 UI나 네트워크 없이 테스트할 수 있는 것이다.

미달 시 실제로 독립 교체하거나 검증하는 경계만 추출한다.

## red · 먼저 깨지는 사례
선행 control.environment control.boundary
실무 [[practice/testing#red]] [[practice/testing#matrix]]

대표 오류를 재현하는 가장 좁은 테스트를 만든다. 신규 기능은 기존 호출자가 기대할 예로 시작한다. 기대값을 고정하고 실행한다.

산출물은 입력, 기대값, 실패 지점이다.

통과 조건은 컴파일·설치 문제와 의도한 단언 실패를 구분한 것이다.

미달 시 이미 녹색이면 잘못된 단언, 실행 대상, 캐시, 누락된 테스트 수부터 확인한다.

## domain · 규칙 구현
선행 control.red model.store
실무 [[practice/architecture#rules]] [[practice/java#value]] [[practice/typescript#decode]] [[practice/python#value]]

가장 작은 성공 경로와 거절 경로를 구현한다. 단위와 상태 변환은 한 곳에 둔다. 예외를 정상값으로 바꾸지 않는다.

산출물은 결정적 함수와 경계 테스트다.

통과 조건은 정상값, 경계 밖, 반복 요청에서 정한 결과가 재현되는 것이다.

미달 시 실패 사례로 입력을 축소하고 기존 외부 동작을 보존한다.

## adapter · 입력 변환·외부 연결
선행 control.domain
실무 [[practice/architecture#contract]] [[practice/java#service]] [[practice/typescript#fetch]] [[practice/python#resource]] [[practice/javascript#fetch]]

전송 자료를 검증하고 주체와 권한 범위를 적용한다. 호출 시간 제한, 취소, 충돌과 중복 요청을 정의한다. 성공 후 필요한 부수 효과만 수행한다.

산출물은 오류 매핑과 저장·통신 어댑터다.

통과 조건은 외부 실패를 주입해도 성공을 보고하거나 이중 반영하지 않는 것이다.

미달 시 트랜잭션과 재시도 경계를 좁히고 미확정 결과를 먼저 조회한다.

## slice · 경로 통합
선행 control.adapter view.components
실무 [[practice/testing#integration]] [[practice/typescript#ui]] [[practice/javascript#events]]

정상 한 건을 실제 진입점부터 화면 또는 응답까지 연결한 뒤 거절과 복구 경로를 붙인다. 임시 응답과 비활성 버튼을 제거한다.

산출물은 실제 입력과 변경된 최종 상태다.

통과 조건은 재조회 또는 재실행으로 결과가 보존되고 실패 직후 다시 사용할 수 있는 것이다.

미달 시 경계별 입출력으로 끊긴 한 구간만 재현한다.

## checks · 회귀·빌드·변경 검토
선행 control.slice view.audit scene.audit
실무 [[practice/testing#matrix]] [[practice/testing#commands]] [[practice/delivery#diff]]

좁은 테스트, 영향 모듈 회귀, 타입·정적 검사와 빌드를 구분한다. 마지막 편집 이후 결과로 갱신하고 diff에서 무관한 변경을 찾는다.

산출물은 대상·명령·통과 수·실패와 생략 이유다.

통과 조건은 핵심 동작의 관찰 근거가 있고 빌드만으로 기능 통과를 선언하지 않는 것이다.

미달 시 실패한 검사의 원인을 고친 뒤 영향 검사만 반복한다.

## release · 권한이 있는 배포와 복구
선행 control.checks
실무 [[practice/delivery#release]] [[practice/data#migration]]

배포 요청이 있을 때만 환경·승인·버전·이행 순서·중단 조건을 확인한다. 기존 배포 도구로 한 환경부터 반영한다.

산출물은 버전, 배포 대상, 상태 검사, 되돌릴 버전이다.

통과 조건은 대상 환경에서 핵심 읽기와 오류율 확인을 마친 것이다.

미달 시 승인이나 안전한 복귀 절차가 없으면 실행을 보류하고 빌드 결과만 인계한다.
