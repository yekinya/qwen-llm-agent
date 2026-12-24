---
category: code.architecture
type: procedure
needs: []
evidence: 근거 경로·관련 심볼
tags: [코드 분석, 저장소 구조, 영향 분석, 읽기 전용, repo map]
---
# 저장소 구조 확인
관련 파일 후보를 좁힌다 → 선언·호출부·테스트를 읽는다 → 변경 범위와 근거 경로만 인계한다
이 단계에서 파일 수정·스크립트 실행·위임은 하지 않는다. 후보가 없으면 파일명과 심볼을 검색한다.
