---
name: contacts
description: 로컬 연락처 검색, 그룹, VIP 및 vCard 관리
---

# 연락처

일정·연락처·메일은 로컬 앱이 먼저다. 허브의 로컬 앱으로 처리하고, 오너가 외부 서비스(구글 웹, `qwen google`, 다른 사이트)를 직접 지정했거나 로컬 앱에 그 기능이나 자료가 없을 때만 외부를 쓴다. 외부로 넘어갈 때는 로컬에서 안 된 이유를 한 줄로 밝힌다.

연락처 도구는 허브를 통해 `mcp__plugin_hub_spokes__contacts__<tool>`로 호출한다. 아래 짧은 도구 이름에도 같은 접두어를 붙인다.

`mcp__plugin_hub_spokes__contacts__contacts_search`에 검색어 `query`, 필요한 `fields`, 선택한 `group`, `limit`을 보낸다. 결과에 `next_cursor`가 있으면 다음 호출의 `cursor`로 사용한다. 동명이인은 `contacts_get({ids})`으로 구분하고 `groups_list`로 그룹을 확인한다. 상세 창은 `window_show({view:"contact",id})`로 연다. 응답에는 요청받은 정보만 표시한다.

소유자 확인 후 `contacts_create`, `contacts_update`, `contacts_delete`, `vip_set`, `groups_create`, `groups_update`, `groups_delete`, `groups_member_set`을 사용한다. vCard 문자열은 승인 후 `contacts_import`의 `vcard`로 전달한다. 저장 전 대상과 변경 내용을 보여 준다.

메일에서 수집한 주소와 사본은 허브가 관리한다. `harvest_addresses`는 허브 워크플로 전용이다. 동기화는 `sync_run`으로 요청하고 `spoke_health`에서 연결 상태를 확인한다. 오너가 이전할 때는 본인 터미널에서 `qwen hub migrate contacts`를 실행하고 CardDAV 계정을 새로 연결한다.
