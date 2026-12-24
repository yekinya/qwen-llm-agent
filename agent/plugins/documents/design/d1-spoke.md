# 문서 바퀴살과 D2 세션 도구

## D1에서 연결한 경로

허브가 [hub.json](../hub.json)으로 [Node 서버](../mcp/server.mjs)를 시작한다. 공용 서버의 SDK, stdio 진입점, 공통 도구와 설정 스키마를 쓴다. 공용 `spoke()`는 Linux에서 엔진 주입 전에 Tauri 번들 이름을 해석한다. 문서는 번들이 없어서 도구 실행과 리소스 구독을 Node 서버에서 처리한다.

프로젝트 등록은 [thread-registry.py](../../../session/thread-registry.py)가 만든 프로젝트별 `.agent/threads/<채널>`을 따른다. [session-host.py](../../../session/session-host.py)는 세션에 프로젝트 경로와 채널을 전달하고 종료 때 채널 폴더를 지운다. [initialize.mjs](../../../core/initialize.mjs)는 프로젝트의 `.agent/cli/profile.json`을 만든다. 이 파일들은 프로젝트마다 따로 있고, 전체 경로를 모은 전역 목록은 없다.

1. 쓰기 가능한 기본 프로젝트에서 세션이 시작되면 [등록 훅](../mcp/register.mjs)이 허브의 `spoke_call`로 `sync_run({scope:{workspace,channel}})`을 요청한다. 읽기 전용 세션, 별도 워크트리, 허브 배치·패널 세션은 등록하지 않는다. 처음 등록할 때 허브가 꺼져 있었다면 허브에 연결된 다음 세션부터 등록된다.
2. 서버는 활성 채널과 프로필을 확인하고 프로젝트 경로와 디렉터리 식별자를 자기 저장소에 기록한다. 세션이 끝난 뒤에도 폴더가 같고 쓰기 권한이 있으며 플러그인이 활성인 경우에만 조회한다. 일반 `sync_run`은 등록된 프로젝트 전체 또는 지정한 폴더를 대상으로 한다.
3. 생성과 저장은 라이브러리의 버전 기록, 열기는 표시 도구의 성공 응답으로 확인한다. 도구와 변경 리소스는 민감 결과로 표시한다. `document.*` 항목은 순번·시각·종류·참조와 ID, 제목, 확장자, 폴더 표시 이름, 버전만 싣는다. 요청, 할 일, 경로와 본문은 색인에 보내지 않는다.
4. 서버 상태와 커서는 macOS의 `~/Library/Application Support/com.qwen.localdocuments/feed.db`, Linux의 `$XDG_DATA_HOME/com.qwen.localdocuments/feed.db`에 보관한다. Linux 기본 데이터 경로는 `~/.local/share`다. 테스트 프로필은 앱 폴더 이름에 `.test`를 붙인다. 저장소 폴더 권한은 0700, 파일 권한은 0600이다.
5. 감시는 임대 기간에만 유지한다. 파일 교체와 첫 저장을 감지하며 macOS에서 디렉터리 감시를 열지 못하면 시스템 Python의 kqueue로 생성 알림을 구독한다. 서버가 재연결되면 허브는 `watch_lifetime=connection`을 확인해 새 임대를 발급한다.

## 조회와 열기

- `documents_list({workspace?,since?,until?,format?,cursor?,limit?})`는 최근 수정 순으로 반환한다. 같은 폴더 이름이 여럿이면 절대 경로로 좁힌다. 회상은 여기에 `query`와 `include_history:true`를 보내 요청과 할 일도 확인한다.
- `documents_search({query,...})`는 제목과 최신 추출 본문을 검색한다. `document_versions({id})`로 저장 이력을 보고 `document_read({id,version?,page_from?,page_to?,paragraph_from?,paragraph_to?,max_chars?})`로 보관된 본문을 읽는다. 문단은 추출 순서이며 쪽과 문단은 1부터 양 끝을 포함한다. Word·스프레드시트의 인쇄 쪽은 PDF 변환 결과를 기준으로 한다.
- `document_open({id})` 또는 `document_open({path})`은 보기 창을 연다. `window_show({id?})`는 ID를 생략하면 최근 문서를 연다. 문서 ID는 허브의 `ref`와 같고 작업 폴더별로 구분된다.
- 메일은 미리보기 경로만 실은 `intent.request`를 낸다. 허브가 문서 앱에 전달할 수 없으면 `mail.window_show({view:"attachments",id:"preview:<요청 ref>"})`로 대체 표시를 요청한다. 메일은 자기 변경 피드에서 2분 이내의 요청을 확인하고 해당 경로를 기본 앱으로 연다. 문서 앱의 경로 거절은 대체 표시 대상에서 제외한다. 허브 자체가 꺼진 동안에는 피드가 전달되지 않는다.

## D2 제안

아래는 D1 당시의 제안이다. [D2 구현과 승인 규칙](../README.md)에서는 문서 창에서 연 세션의 작업 사본에 한해 적용과 새 버전 저장을 허용한다. 읽기는 형식별 허용 목록을 사용한다.

현재 빌드의 [헤드리스 세션](../gate/headless.mjs)에서 빈 문서를 열어 `skill.tools`와 `readOnlySkill(skill).tools`를 세었다. 아래 수는 공통 서식 도구 2개, 창 보기 도구 3개를 더하기 전의 값이다.

| 형식 | 도구 수 | 실제 입력과 실행 방식 |
|---|---:|---|
| [HWP·HWPX](../gate/formats/hwp.mjs) | 81개 중 읽기 필터 26개 | 엔진 표면 또는 창 브리지에 문단·표·칸·선택 영역을 지정한다. |
| [Word](../gate/formats/docx.mjs) | 48개 | `read_document`와 연산 47개다. 블록 번호나 종류로 대상을 정하고 변경 뒤 번호를 다시 읽는다. |
| [PowerPoint](../gate/formats/pptx.mjs) | 65개 | `read_deck`과 연산 64개다. 목록 77개에서 비공개·보류 13개를 제외한다. `target.slide`와 선택적인 `target.el`을 쓴다. |
| [집중 편집](../gate/formats/content.mjs) | 7개 | 읽기·찾기 2개와 블록 ID·표 좌표를 쓰는 변경 5개다. |

[창 도구](../gate/formats/live.mjs)는 실행 중 목록이 바뀐다. 질문 모드의 허용 목록은 Word 6개, 슬라이드 3개다. [연산 어댑터](../gate/formats/ops.mjs)는 원래 JSON Schema를 우선하고 없을 때 시그니처를 해석한다.

| 제안 도구 | 입력과 역할 |
|---|---|
| `document_session_open` | `{id, version?, mode}`로 저장본이나 현재 창에 연결하고 대화에 묶인 `session_id`와 `revision`을 반환한다. |
| `document_session_tools` | `{session_id}`로 해당 형식과 모드에서 쓸 수 있는 이름·입력 스키마·승인 등급만 조회한다. |
| `document_session_read` | `{session_id, name, input}`으로 허용 목록에 있는 읽기만 실행한다. 창의 이동·찾기·배율은 별도 `document_session_view`로 분리한다. |
| `document_session_apply` | `{session_id, revision, name, input}`을 검증하고 승인된 변경을 작업 사본에 반영한다. 현재 버전과 실제 변경 결과를 돌려준다. |
| `document_session_save` | `{session_id, revision}`으로 원본의 변경 여부를 검사하고 승인 후 새 버전을 보관한다. |
| `document_session_close` | `{session_id}`로 세션 자원을 해제한다. 저장을 암묵적으로 실행하지 않는다. |

읽기 허용 여부는 서버가 형식과 연산별로 검사한다. 도구 이름 접두사만으로 권한을 정하지 않는다. 패널은 `assistant.request`와 `assistant.cancel`을 보내며 허브가 `assistant_reply`로 답과 변경 제안을 전달한다. 오너가 제안을 선택해야 변경을 실행한다. 모델 호출과 반복 실행은 qwen 메인 세션이 맡는다.
