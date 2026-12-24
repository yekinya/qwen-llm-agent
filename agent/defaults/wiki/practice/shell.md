---
category: code.implementation
type: example
tags: [bash, sh, 셸, 쉘, 배치, 파이프]
---
# 배치 셸 · macOS와 Linux

## safety

**해석기와 인자 경계.** shebang과 실제 호출 방식을 비교한다. macOS 기본 Bash 3 계열과 Linux Bash의 차이를 확인한다. POSIX sh에서 배열과 pipefail을 가정하지 않는다. Bash에서는 명령과 인자를 배열로 유지하고 `"$@"`로 전달한다. eval을 사용하지 않는다. 경로는 공백·줄바꿈·하이픈으로 시작하는 파일을 포함해 시험한다.

## atomic

**실패해도 기존 결과 유지.** 아래는 신뢰하는 작업 폴더 안의 예다. 같은 디렉터리에 임시 파일을 만들고 검증 뒤 교체한다.
```bash
#!/usr/bin/env bash
set -eu
test -f ./input.txt || exit 2
tmp=$(mktemp ./result.XXXXXX)
trap 'rm -f "$tmp"' EXIT
LC_ALL=C sort ./input.txt > "$tmp"
test -s "$tmp" || exit 3
mv -f "$tmp" ./result.txt
```
빈 결과가 유효하다면 건수 계약을 따로 둔다. 기존 파일 대체 권한과 대상이 디렉터리가 아닌지 확인한다.

## pipeline

**성공 코드 오인 방지.** `test-command | tail`은 앞 명령 실패를 가릴 수 있다. 실제 검사는 단독 실행하고 로그는 별도로 읽는다. 부득이한 Bash 파이프는 pipefail과 PIPESTATUS를 다음 명령 전에 확인한다. grep의 일치 없음과 읽기 오류는 구분한다. set -e는 조건문과 명령 목록에서 기대와 다르게 작동할 수 있어 중요 단계는 명시적으로 분기한다.

## portable

**이식성 점검.** BSD와 GNU의 sed -i, date, stat, readlink 옵션은 운영체제와 설치된 구현을 확인한 뒤 선택한다. 공통 경로에는 임시 출력 후 교체나 이미 설치된 언어 표준 라이브러리를 우선한다. 크론 환경에서 PATH·작업 폴더·locale·시간대가 대화형과 같은지 확인한다.

## signals

**종료와 재개.** INT와 TERM에서 새 작업 접수를 멈추고 자신이 시작한 자식만 종료·대기한다. 원래 종료 코드를 지킨다. 잠금 디렉터리 생성은 원자적으로 시도하고 실패한 인스턴스가 다른 소유자의 잠금을 지우지 않게 한다. kill -9 뒤 남은 잠금은 소유자와 만료 정책을 확인한다.
