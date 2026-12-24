---
category: life.documents
type: procedure
tags: [문서 편집, 한글, 오피스, HWPX, PDF]
---
# 보관 문서의 부분 수정

## locate · 수정 위치와 보존 범위
선행 -
실무 [[practice/documents#locate]] @hwp [[practice/hwp#locate]] @hwpx [[practice/hwpx#locate]]

이름이 비슷한 원본과 수정본, 파일 형식, 본문과 표의 위치를 구별한다. 보기 요청은 해당 창이 열리면 끝낸다.

산출물은 수정 대상 ID와 해당 항목의 정확한 원문이다.

통과 조건은 바꿀 범위가 하나로 결정되고 편집 가능 여부를 확인한 것이다.

미달 시 후보의 앞뒤 문장 또는 행과 열로 대상을 좁힌다.

## patch · 변경 전후 대조와 사본 저장
선행 documents.locate writing.verify
실무 [[practice/documents#patch]] @hwp [[practice/hwp#patch]] @hwpx [[practice/hwpx#patch]]

요청한 문구만 변경한다. 문단, 표와 셀을 따로 확인하고 원본을 덮어쓰지 않는다.

산출물은 검증을 마친 수정본 경로와 변경 목록이다.

통과 조건은 요청한 항목을 모두 바꾸고 다른 추출 항목은 그대로인 것이다.

미달 시 같은 입력을 반복하지 말고 최신 파일을 다시 읽는다. 변환 제약이면 지원 범위를 설명한다.

## review · 수정본과 표시 결과 확인
선행 documents.patch
실무 [[practice/documents#review]] @hwp [[practice/hwp#review]] @hwpx [[practice/hwpx#review]]

수정 위치와 인접 내용을 대조한다. 렌더링, 저장, 표시, 사용자의 시각 확인은 각각 다른 결과다.

산출물은 실제 수정본 이름과 확인한 범위다.

통과 조건은 수정본을 다시 열어 수정 결과를 확인하고 미확인 항목을 구분한 것이다.

미달 시 창만 실패했으면 저장한 사본을 연다. 중복 사본을 만들지 않는다.
