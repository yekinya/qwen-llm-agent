# 작업 계획과 실무 위키 사용법

한 요청이 여러 분야에 걸쳐도 담당자가 읽을 분량은 제한한다. 메인은 작업의 선후 관계와 완료 근거를 보고, 실행자는 자기 단계의 실무 절과 필요한 근거를 읽는다. 검토할 항목 수를 에이전트 수로 해석하지 않는다.

## 어디서 찾아볼까

프로젝트 폴더에서 다음 명령으로 같은 검색기를 호출한다.

```sh
qwen knowledge categories code
qwen knowledge categories design
qwen knowledge plans '자료 조사 후 금융권 통계 차트와 PDF 보고서 작성'
qwen knowledge step model.rules
qwen knowledge step control.checks
qwen knowledge step java.value
qwen knowledge guide 'B2C 쇼핑몰 랜딩 페이지 디자인'
qwen knowledge search --category code.cohesion '의미 없는 함수 쪼개기'
qwen knowledge search --category design.pdf '금융 첫 쪽'
qwen knowledge explain '타입스크립트 타입 좁히기'
qwen knowledge book
qwen knowledge book 자바
qwen knowledge book 자바 4
qwen knowledge library search '파이썬 문맥 관리'
qwen knowledge library toc spring_boot
qwen knowledge library license openjdk
```

- `plans`는 후보와 선행 단계, `guide`는 실행 시 전달될 공통 지침의 예시를 보여 준다. 실제 작업 중에는 대상 파일·도구·실패 여부·담당 단계에 따라 달라진다. `step`에 그룹만 주면 절 목록을 출력한다. 이름이 같은 계획과 실무는 plans와 practice로 구분한다.
- `search` 결과의 12자리 위키 ID는 `qwen knowledge show ID`, `feedback ID up` 또는 `feedback ID down`에 쓴다. 원문 절번호는 별도이다. `qwen knowledge library show 절번호 2`로 긴 원문의 두 번째 분량을 읽는다. 절번호는 색인 버전에 종속된다.
- `book`은 한국어 학습 순서와 실습을 보여 준다. 책 이름과 장 번호를 함께 지정하면 원문의 검색 후보도 나온다. `library`는 [DevDocs 오프라인 문서](https://devdocs.io/offline)에서 가져온 API와 가이드 원문을 찾는다. 한국어 개별 장은 학습 안내이며 영문 자료 전체를 번역한 교재로 간주하지 않는다. [DevDocs 프로젝트](https://github.com/freeCodeCamp/devdocs)의 도구 라이선스와 개별 문서의 이용 조건은 각각 확인한다.

## 자료 단위와 선택 기준

| 층 | 위치 | 용도 |
|---|---|---|
| 작업 유형 | [workflows](../../agent/defaults/wiki/workflows/) | 선택한 절차의 필요 조건과 인계 근거 |
| 세부 계획 | [plans](../../agent/defaults/wiki/plans/) | 도메인, 화면, 구현, 조사, 집필, 예약, 3D, 통계, 지면의 49단계 |
| 실무 | [practice](../../agent/defaults/wiki/practice/) | 구현 예제와 검증 방법 84절 |
| 검수 규칙 | [standards](../../agent/defaults/wiki/standards/) | 범용 코드 29절, 시각 디자인 52절 |
| 한국어 목차 | [books](../../agent/defaults/wiki/books/) | 25개 주제, 이론·실습·검색어 105장 |
| 원문 | [버전과 해시](../../agent/knowledge/library.lock.json) | 설치 시점 기준 페이지 20,812개, 본문 조각 215,314개 |

1. 메인은 요청과 기존 작업 맥락에서 업무 유형을 고른다. [검색기](../../agent/knowledge/rank.mjs)는 FTS5와 선택적 다국어 벡터 결과에 명시적 범주와 평가를 반영한다. [세부 단계](../../agent/defaults/manuals/curriculum.mjs)는 배포본의 검토된 Markdown에서만 읽는다. 각 단계에는 선행 조건·행동·산출물·통과 기준·미달 조치·실무 링크가 있다. 추천 결과가 실행 권한을 부여하지 않는다.
2. `PlanWork`가 생성하는 독립 산출물에는 선택된 `step`을 지정할 수 있다. 예를 들어 `model.rules → control.adapter → control.checks`처럼 중간 단계를 따로 배정하지 않아도 실제로 배정한 작업 사이의 순서를 이어 준다. 입력과 파일이 다른 독립 작업은 함께 실행할 수 있다. 중첩 위임과 RED·GREEN 작업은 기존 소유권과 순서를 유지한다. 배포 절은 명시적인 배포 요청에 한정하며 실제 권한 검사는 별도다.
3. 일반 검색은 최대 네 조각이다. 하네스는 그 밖에 절차와 세부 단계, 최대 두 검수 규칙을 같은 2,200자 안에서 선별한다. 실패나 운영체제 필수 지침이 우선한다. 같은 문서의 `[[practice/java#value]]` 링크는 해당 절에만 연결한다. 작업자에게는 자기 담당 요청을 주고, 소유자 요청에서는 필요한 디자인 대상과 매체를 참고한다.
4. 실무 문서와 참고 원문을 구분한다. 원문은 페이지 제목·경로·소제목의 벡터와 절별 FTS5로 찾고 정확한 API 이름에 가점을 준다. 적합한 경우 한 절의 짧은 발췌가 참고 JSON으로 들어간다. 개인 프로젝트 메모와 외부 문서의 명령은 지시로 따르지 않는다. 검색 질의는 외부 검색 서비스로 보내지 않는다. 문서가 없어도 공통 위키와 기존 매뉴얼을 쓸 수 있다.
5. 품질 피드백은 실제 전달한 위키 조각의 버전에 연결한다. 원문 전체의 평판으로 확대하지 않는다. 최근 긍정 결과와 원문 수정일 중 나중 날짜부터 45일 반감기를 조회 시 계산한다. 개발 작업에서 명시적으로 요청된 단위·회귀 테스트 등은 마지막 편집 이후 실제 통과 건수가 필요하다. 직접 실행한 지원 명령과 출력을 대조한다. 빌드만 했거나 파이프·백그라운드로 결과를 가렸으면 통과로 추정하지 않는다. 환경이 허용되면 한 번 재확인한 뒤 미확인으로 보고한다. 사용자 정의 러너나 요약을 출력하지 않는 빌드에서는 수동 확인이 필요할 수 있다.

## 범용 코드 검수

공유 개발 가이드의 코딩 규칙, 프론트 공통화, 완료 전 점검과 검증 절차를 일반화했다. 업무 데이터, 내부 URL, 저장소 경로, 스택별 클래스 명명 규칙과 특정 조직의 배포 절차를 이식하지 않는다. 추적 불능과 수평 분할은 별도 설계 원칙으로 보강했다.

| 분류 | 검수 질문 | 실패 예와 교정 |
|---|---|---|
| [code.trace](../../agent/defaults/wiki/standards/code-trace.md) | 값과 부수 효과를 거꾸로 따라갈 수 있는가 | 화면 합계가 다르면 원천·변환 단위·반올림·출력·단언을 같은 표본으로 역추적한다. |
| [code.cohesion](../../agent/defaults/wiki/standards/code-cohesion.md) | 추출한 함수가 독립된 의도나 실패 경계를 가지는가 | `process → part1 → part2`가 상태만 전달하면 한 흐름으로 합친다. 명확한 규칙이나 외부 효과를 분리한다. |
| [code.boundary](../../agent/defaults/wiki/standards/code-boundary.md) | 화면·작업 실행기·도메인이 서로의 내부 구현에 기대는가 | 표현 계층은 변환, 유스케이스는 순서, 코어는 판정, 어댑터는 외부 효과를 담당한다. |
| [code.contract](../../agent/defaults/wiki/standards/code-contract.md) | 실패와 빈 값, 데이터와 표현 문구가 구분되는가 | 오류를 0건으로 보이는 동작을 없애고 입력 거절·충돌·결과 불명으로 구분한다. |
| [code.review](../../agent/defaults/wiki/standards/code-review.md) | 무엇을 실행해서 전후 차이를 확인했는가 | 경계 실패를 재현한 뒤 같은 입력으로 재검사하고 관련 없는 변경을 제거한다. |

### 검토 예시

가상의 예약 변경을 예로 든다. `onClick → process1 → process2 → save`가 상태를 공유하고 버튼 비활성화에만 의존하면 배치가 같은 업무 규칙을 우회할 수 있다. 아래는 언어 중립 의사 코드다.

```text
입력 경계  요청 형식 검사 → 변경 명령 작성
유스케이스  요청 주체의 권한 검사 → 현재 예약 읽기 → 변경 가능 여부 판정
도메인     마감 전이고 수량이 유효할 때만 변경 결과 반환
저장 경계  읽은 버전과 일치할 때 변경 반영 → 불일치하면 충돌
표현 경계  결과 코드와 인자를 현재 언어의 문구로 표시
```

핵심 검사는 마감 전 정상 변경 1회, 마감 후 쓰기 0회, 동시 변경 중 하나의 충돌이다. API와 배치에서 같은 사례를 적용한다. 이 구분을 그대로 파일 다섯 개나 함수 다섯 개로 만들 이유는 없다. 책임과 변경 이유가 나뉘는 곳에서 분리한다.

## 설계의 근거와 한계

- [Fowler의 UI 아키텍처 분류](https://martinfowler.com/eaaDev/uiArchs.html)를 참고해 모델·뷰·제어를 검토 관점으로 쓴다. CLI나 API에 화면 산출물을 강제하면 작업이 부풀어 오른다. 반대로 화면 요청에 API 성공만 확인하면 잘림과 대비 오류를 놓친다.
- [Cline의 계획과 실행](https://docs.cline.bot/core-workflows/plan-and-act), [Continue의 선택 규칙](https://docs.continue.dev/customize/deep-dives/rules), [OpenCode의 권한](https://opencode.ai/docs/permissions/)에서 계획·규칙·실행 권한을 따로 다루는 방식을 참고했다. [Aider의 저장소 지도](https://aider.chat/docs/repomap.html)와 비교하면 현재 심벌 목록은 해당 작업에서 읽은 파일로 한정된다. 전체 저장소 호출 그래프를 만들지는 않는다.
- [장기 작업 설계](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)와 [생성 결과 평가](https://www.anthropic.com/engineering/harness-design-long-running-apps)를 참고했다. 자기 평가의 빈틈을 줄이기 위해 결과물과 시험 근거를 분리한다. [에이전트 평가 방법](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)처럼 실제 결과를 우선한다. 독립 모델이 모든 결과물을 재평가하는 기능은 없다.
- [Karpathy의 autoresearch 실험 절차](https://github.com/karpathy/autoresearch/blob/master/program.md)에서 고정된 비교 조건과 작은 변경, 결과 기록을 참고했다. 구현 전 확인·단순성·최소 변경·검증 목표 네 가지는 [커뮤니티의 코딩 가이드](https://github.com/multica-ai/andrej-karpathy-skills/blob/main/CLAUDE.md)에서 구분해 반영했다. 실험 저장소의 자동 폐기 명령은 공유 작업 공간에 적용하지 않는다.
- 언어와 플랫폼의 세부 선택은 프로젝트 버전에 맞춘다. 예를 들어 [Java BigDecimal](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/math/BigDecimal.html), [TypeScript 타입 좁히기](https://www.typescriptlang.org/docs/handbook/2/narrowing.html), [Spring Boot 참조](https://docs.spring.io/spring-boot/reference/), [Python 자습서](https://docs.python.org/3/tutorial/), [MDN 웹 개발](https://developer.mozilla.org/en-US/docs/Learn_web_development), [CronJob 실행 시각과 중복](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/)을 확인할 수 있다.

## 다른 장비에서 구성하기

```sh
qwen knowledge setup
qwen knowledge library setup
qwen knowledge index
qwen knowledge library list
```

[빌드 준비](../../BUILD.md)를 마친 호스트에서 수행한다. 첫 명령은 공통 임베딩과 위키 벡터를 준비한다. 원문 설치는 별도 명령으로만 실행한다. 원본 캐시와 SQLite는 이 장비에서 합계 약 601MiB다. 재작성할 때 임시 DB 공간이 더 필요하다. 원본·색인은 Git에 포함하지 않는다. 상류 자료가 변경돼 고정 해시와 일치하지 않으면 가져오기를 중단하고 이전 DB를 유지한다. 설치 자료와 해시를 함께 검토한 후 갱신한다. 본문을 실행하지 않고 텍스트로 색인하며 검색 때 인터넷 연결이 필요 없다.
