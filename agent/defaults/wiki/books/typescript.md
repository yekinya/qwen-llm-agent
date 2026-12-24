---
category: code.books
type: reference
tags: [TypeScript 타입스크립트, typescript]
---
# TypeScript 타입스크립트 · 이론과 실습

## 1 · 타입과 런타임

정적 검사 뒤 지워지는 타입과 실제 값의 형태를 분리한다. JSON 경계는 unknown으로 받아 필요한 필드를 확인한다.

실습 · 잘못된 응답을 타입 단언으로 통과시킨 경우와 파서가 거절한 경우의 첫 실패 지점을 비교한다.

참조 · qwen knowledge library search typescript Everyday Types

## 2 · 타입 좁히기와 가드

분기별로 값이 될 수 있는 집합을 줄인다. 참·거짓 검사에서 0과 빈 문자열을 잃지 않도록 nullish 검사를 구분한다.

실습 · 0, 빈 문자열, null, 누락 필드, 유효 객체를 같은 파서에 넣어 기대 결과를 단언한다.

참조 · qwen knowledge library search typescript Narrowing

## 3 · 판별 유니온과 상태

요청 대기·성공·실패별로 유효한 데이터만 둔다. 분기를 모두 처리했음을 never로 검증한다.

실습 · 취소 상태를 추가해 누락된 렌더러가 컴파일 단계에서 드러나는지 본다.

참조 · qwen knowledge library search typescript discriminated unions

## 4 · 제네릭과 추론

여러 자리에 같은 타입 관계를 보존할 때 타입 매개변수를 쓴다. 문자열 키를 객체의 유효한 키로 제한한다.

실습 · 사용자 목록과 제품 목록에 같은 선택 함수를 쓰고 존재하지 않는 키를 넘겨 오류를 확인한다.

참조 · qwen knowledge library search typescript Generics

## 5 · 매핑과 조건부 타입

원본 키를 순회해 읽기 전용·선택적·이벤트 형태를 만든다. 중첩된 변환이 오류 메시지를 숨기면 중간 타입에 이름을 부여한다.

실습 · 필드 추가 뒤 새 이벤트가 반영되는지, 서버에 보낼 수 없는 필드가 제외되는지 검사한다.

참조 · qwen knowledge library search typescript Mapped Types

## 6 · 함수와 호환성

인자와 반환값의 관계가 달라질 때만 오버로드를 쓴다. 선택 인자는 실제로 생략될 수 있어야 한다.

실습 · 콜백의 매개변수 범위를 바꿔 strict 설정에서 안전한 대입과 거절되는 대입을 구분한다.

참조 · qwen knowledge library search typescript Function overloads

## 7 · 모듈과 빌드

편집기와 실행기가 같은 진입점을 참조하는지 확인한다. 타입 전용 의존성과 런타임 의존성을 구별하고 순환을 끊는다.

실습 · 소스 폴더 밖에서 빌드 출력을 로딩해 별칭·확장자·내보내기 차이로 깨지는 경로를 찾는다.

참조 · qwen knowledge library search typescript Module Resolution

## 8 · 널과 인덱스 접근

목록 인덱스와 사전 조회는 실패 가능성을 드러낸다. 속성 생략과 명시적 undefined를 직렬화 전후 구분한다.

실습 · 빈 배열과 마지막 원소 이후 접근, 빈 키를 시험한다. non-null 단언 없이 실패 결과를 호출자에게 돌려준다.

참조 · qwen knowledge library search typescript noUncheckedIndexedAccess

## 9 · 공개 계약과 회귀

라이브러리의 공개 타입 표면을 최소화한다. 외부 요청과 내부 모델의 진화 속도가 다르면 변환을 경계에 둔다.

실습 · 발행된 타입으로 소비자 예제를 다시 컴파일하고 잘못된 입력의 타입 오류와 실제 런타임 거절을 각각 확인한다.

참조 · qwen knowledge library search typescript Declaration Files
