---
category: code.implementation
type: example
language: typescript
tags: [TypeScript, 타입 가드, 제네릭, 타입스크립트]
---
# TypeScript · 외부 자료 검증부터 UI까지

## decode

**외부 입력은 unknown으로 받는다.** JSON 타입 단언은 런타임 확인을 하지 않는다. 스키마가 있으면 기존 파서를 쓰고 오류에 필드 위치를 보존한다.
```ts
type Item = { id: string }
function decode(x: unknown): Item {
  if (!x || typeof x !== 'object' || !('id' in x)
      || typeof x.id !== 'string' || !x.id.trim()) {
    throw new TypeError('item.id')
  }
  return { id: x.id }
}
```
누락·null·숫자·공백을 주입한다. ID를 정규화할지는 소비자 계약에 맞춘다.

## state

**상태 조합을 타입으로 제한한다.** 로딩과 오류가 동시에 참이 될 수 없으면 판별 유니언으로 표현한다. 모든 분기를 소비하는 곳은 never로 누락을 검출한다.
```ts
type Load<T> = {tag:'idle'|'loading'} |
  {tag:'ready', data:T} | {tag:'error', reason:string}
function label(s: Load<string[]>): string {
  switch (s.tag) {
    case 'idle': case 'loading': return s.tag
    case 'ready': return String(s.data.length)
    case 'error': return s.reason
    default: { const missing: never = s; return missing }
  }
}
```
새 상태 추가 시 소비자 컴파일이 실패하는지 확인한다.

## fetch

**요청 경계.** API는 AbortSignal과 변환 함수를 받고 HTTP 실패와 잘못된 본문을 구별한다. 204의 빈 본문은 별도 계약으로 둔다.
```ts
async function get<T>(url:string, signal:AbortSignal,
                      parse:(raw:unknown)=>T):Promise<T> {
  const res = await fetch(url,{signal})
  if (!res.ok) throw Error(String(res.status))
  const raw:unknown = await res.json()
  return parse(raw)
}
```
느린 이전 요청과 빠른 현재 요청의 순서를 뒤집어 이전 결과가 현재 상태를 덮지 않는지 확인한다.

## ui

**입력·렌더링·도메인 모델.** 폼의 입력 문자열을 편집 중에는 그대로 유지한다. 숫자 변환은 제출 시점에 빈 문자열과 0을 구분해 수행한다. 외부 DTO에서 화면용 값은 순수 함수로 변환하고 날짜·금액 표시 문자열을 도메인 값으로 역사용하지 않는다. 선택 상태는 안정된 ID로 저장한다.

## generic

**타입 연결이 있는 추상화.** 키와 값의 관계를 `K extends keyof T`와 `T[K]`로 보존한다. 입력과 반환 사이에 실제 관계가 없으면 호출자가 임의 타입을 지정할 수 있는 제네릭을 없앤다. 객체의 구체 타입을 유지하며 필드를 검증할 때는 satisfies를 검토한다. strictNullChecks와 옵션 필드의 누락 의미를 확인한다.

## build

**빌드 경계.** 패키지 exports, moduleResolution, ESM/CJS, 런타임의 실제 import 경로를 대조한다. type-only 의존성은 import type으로 분리한다. 번들러가 타입을 제거할 수 있으므로 프로젝트의 typecheck와 실제 번들 실행을 둘 다 확인한다. 오류를 감추려고 strict를 끄거나 any를 퍼뜨리지 않는다.
