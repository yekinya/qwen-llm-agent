---
category: quality.recovery
type: procedure
needs: []
evidence: 원인·재검사 결과
tags: [복구, 중단, 오류]
---
# 실패한 단계 복구
마지막 정상 결과와 최초 오류 확인 → 실패한 의존 단계만 격리 → 원인 변경 후 제한 재시도 → 독립 작업 진행 → 복구·남은 조치 기록
동일 조건의 호출이나 부수 효과가 있는 동작은 재실행하지 않는다.
