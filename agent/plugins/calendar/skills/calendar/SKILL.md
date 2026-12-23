---
name: calendar
description: 로컬 캘린더의 일정 검색, 반복 일정 편집 및 초대 응답
---

# 캘린더

일정·연락처·메일은 로컬 앱이 먼저다. 허브의 로컬 앱으로 처리하고, 오너가 외부 서비스(구글 웹, `qwen google`, 다른 사이트)를 직접 지정했거나 로컬 앱에 그 기능이나 자료가 없을 때만 외부를 쓴다. 외부로 넘어갈 때는 로컬에서 안 된 이유를 한 줄로 밝힌다.

캘린더 도구는 허브를 통해 `mcp__plugin_hub_spokes__calendar__<tool>`로 호출한다. 아래 짧은 도구 이름에도 같은 접두어를 붙인다.

`mcp__plugin_hub_spokes__calendar__calendars_list`로 대상을 고르고 `events_search`에 `from`, `to`와 필요한 `query`, `calendars`, `limit`, `cursor`를 보낸다. 원본은 `events_get({ids})`, 알림 시각은 `alarms_list({from,to})`로 확인한다. 창에서 보려면 `window_show({view:"event",id})`를 사용한다.

소유자 확인 후 `events_create`, `events_update`, `events_delete`를 사용한다. 반복 일정은 해당 회차의 원래 시작 시각 `occurrence`와 적용 범위 `scope`를 확인한다. `this`는 한 회차, `following`은 이후 회차 포함, `all`은 전체다. `invite_respond`에는 승인받은 응답 ACCEPTED, TENTATIVE, DECLINED 중 하나를 보낸다. 허브가 메일 작성 창을 열면 소유자가 내용을 검토하고 발송한다.

`events_import_ics`와 `birthdays_sync`는 허브 워크플로 전용이다. 동기화는 `sync_run`으로 요청한다. 오너가 이전할 때는 본인 터미널에서 `qwen hub migrate calendar`를 실행하고 CalDAV 계정을 새로 연결한다.
