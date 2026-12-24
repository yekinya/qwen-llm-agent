---
category: life.schedule
type: procedure
needs: [integration, gui, agenda, watch, build]
evidence: 모의 결과·중복 방지
channel: schedule
tags: [워크플로, 자동화, 정기 실행, 스케줄링, workflow, automation]
---
# 반복 작업과 하위 흐름 조합
입력·결과·시간대와 중복 방지 키 정의 → 단일 실행 모의 검증 → 승인된 등록만 실행 → 등록 ID·다음 실행·중지 방법 확인
조회 실패는 한 번만 재검토하고 결과가 불명인 전송·입력은 재실행하지 않는다. 막힌 단계만 보류하고 독립 단계는 계속한다.
