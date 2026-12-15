# Qwen 실행 권한과 창작물 검수

설치된 macOS용 `qwen`은 CLI와 자식 프로세스에 같은 Seatbelt 규칙을 적용한다. 실행 환경과 도구 승인 정책은 별개로 고른다. 세션 안에서는 `/access`로 확인한다. 설정을 바꾸려면 `/exit` 후 같은 작업 폴더에서 새 옵션과 함께 `--continue`로 재개한다. Qwen 추론 서버는 재시작할 필요가 없다.

## 실행 범위

| `-s` 또는 `--sandbox` | 파일 쓰기 | 네트워크와 미리보기 |
|---|---|---|
| read-only | 세션 기록과 캐시용 `.agent`, `.agent-local` 예외 | 지정한 서비스만 사용 |
| workspace-write | 선택한 프로젝트 내부 | 지정한 서비스만 사용 |
| developer (기본) | 선택한 프로젝트 내부 | 외부 접속, 로컬 서버와 브라우저 검사 |
| danger-full-access | 프로젝트 외부 쓰기 허용, 외부 삭제 차단 | 네트워크와 브라우저 검사 |

제한 모드도 로컬 모델과 카탈로그, 명시한 MCP 포트 등 실행에 필요한 연결을 허용한다. 외부 파일 읽기는 사용자의 macOS 권한을 따른다. 워크트리에는 원본과 다른 버전에 대한 추가 제한이 있고 전체 접근을 적용할 수 없다.

- `-a on-request`가 기본이다. 개발 모드에서 일상적인 내부 작업은 허용하며 사용자 지정 ask·deny 규칙과 계획 모드를 적용한다.
- `-a untrusted`는 일괄 허용을 끄고 도구별 판정에 따른다.
- `-a never`는 승인 창을 띄우지 않는다. 명시적인 승인 요구는 거절한다. 실행 중 OS가 거부한 명령을 자동으로 권한 상승하여 다시 실행하지 않는다.

```sh
qwen -s developer -a on-request
qwen -s read-only -a untrusted
qwen -s workspace-write -a on-request
qwen -s danger-full-access -a never
```

마지막 조합은 프로젝트의 훅, 플러그인과 설치 스크립트도 외부 파일에 쓸 수 있으므로 신뢰하는 코드에서만 사용한다. [실행기](../../agent/bin/qwen-local-cli.sh)가 모든 허용 규칙 뒤에 실제 작업 폴더 밖의 unlink와 하드 링크 생성 차단, 작업 폴더 자체의 삭제 차단을 적용한다. `rm`, 절대 경로, 상대 경로, 심볼릭 링크 경유, 자식 프로세스의 직접 삭제도 해당한다. 외부 파일을 원자적으로 교체하는 일부 명령도 실패할 수 있다. 전체 접근에서는 기존 외부 파일 내용을 덮어쓰거나 비우는 동작이 가능하다. 별도 서비스로 위임한 작업은 그 서비스의 권한에 따른다.

## 공통 가이드와 분야 선택

[검수 순서](../../agent/defaults/manuals/quality/SKILL.md)와 요청에 맞는 문서를 메인과 작업자에게 제공한다. 프로젝트에 복사하지 않아도 된다. 아래 명령으로 선택 결과와 내용을 미리 볼 수 있다.

| 조회 명령 | 관찰할 내용 |
|---|---|
| [qwen manual website](../../agent/defaults/manuals/quality/references/website.md) | 정보 위계, 실제 콘텐츠, 키보드와 모바일, 핵심 행동과 결과 |
| [qwen manual b2b](../../agent/defaults/manuals/quality/references/web-business.md) | 금융·공공 등 반복 업무의 진입·조회·통계, 표 밀도와 선택 상태 |
| [qwen manual b2c](../../agent/defaults/manuals/quality/references/web-consumer.md) | 에디토리얼·커머스·제품 스토리·포스터·일러스트·공간 체험 중 한 방향 선택 |
| [qwen manual game](../../agent/defaults/manuals/quality/references/game.md) | 플레이 판독성, 접지와 충돌, 목표 달성·실패·재시작, 성능 |
| [qwen manual landscape](../../agent/defaults/manuals/quality/references/landscape.md) | 공간의 깊이, 실제 치수, 지형과 재질, 다른 시점에서의 완성도 |
| [qwen manual detail](../../agent/defaults/manuals/quality/references/detail.md) | 주제에 맞는 접합·형상·재질·광학·동작과 성능 비교 |
| [3D 공통 기준](../../agent/defaults/manuals/quality/references/rendering.md) | C++ 베이크와 동적 조명, PBR·GLSL·반사, 카메라 이동과 비교 |

## 실행과 판정

1. 빌드가 있으면 최신 소스로 실행한다. 정적 결과는 `dist`, `build`, `out`, 프로젝트 루트, index.html이 있는 유일한 하위 폴더 순으로 찾는다. 다른 경우 `.agent/preview.json`에 `{"target":"preview"}` 또는 실행 중인 `{"target":"http://127.0.0.1:5173/"}`를 저장한다. 개발 서버는 127.0.0.1에 바인딩한다.
2. 관련 소스 변경을 감지하면 메인 에이전트가 최종 보고하기 전에 [검사기](../../agent/visual/inspect.mjs)를 실행한다. 브라우저 전용 중계기는 세션 키를 확인하고 로컬 HTTP 주소와 분야만 받는다. 호스트의 Chrome에서 임시 프로필과 브라우저 샌드박스를 사용한다. 원본 서버와 허용된 Three.js CDN 경로의 GET·HEAD 요청을 허용한다. 로그인, 외부 API, WebSocket 등이 필요한 앱은 테스트 데이터나 별도 통합 검사가 필요하다.
3. 웹은 데스크톱과 모바일, WebGL2는 첫 화면과 W 키·드래그 후 화면을 저장한다. 접힌 HTML details가 보이면 첫 번째 항목에 포커스를 주고 Enter로 펼친 뒤 추가로 캡처한다. 요청 실패, 예외, 로딩 잔류, 가로 넘침, 이미지, WebGL 그리기와 링크 오류, 단색 화면을 확인한다. 단일 프로그램으로 한 프레임에 한 번만 그리는 3~512개 삼각형의 장면은 단순 메시 의심으로 재검토한다. 이 기준은 의도적인 저폴리나 합쳐진 메시도 잡을 수 있다.
4. 모델이 캡처와 조작 근거를 보고 형태·위계, 표면·가독성, 빛·색상, 동작·반응성을 각각 0~3점으로 보고한다. 네 항목 모두 2점 이상이고 미해결 오류가 없어야 통과한다. 낮은 점수나 누락은 한 번 보완 요청하고 변경된 화면은 최초 검사를 포함해 최대 세 번 자동 검사한다. 점수와 실행 근거가 없으면 완료로 판정하지 않는다. `/result`에서 결과를 확인한다.
5. 실행 기록은 작업 폴더의 `.agent-local/quality/<검사 ID>/report.json`과 JPG 두 장에서 네 장이다. 오류로 화면 생성 전에 중단되면 이미지가 없을 수 있다. 캡처에는 페이지 내용이 담기므로 테스트 데이터를 사용한다. 화면 변화만으로 게임 승리, 버튼의 실제 기능, 미술 완성도를 입증하지 못한다. 프로젝트 전용 기능 테스트를 함께 실행한다.

터미널에서 개별 검사만 실행할 수 있다. 이때는 브라우저 결과만 나오며 모델의 평가를 별도로 받지 않는다.

```sh
qwen verify dist website
qwen verify http://127.0.0.1:5173/ game
qwen verify preview landscape
qwen verify preview detail
```

## 웹 스타일 선택

[웹 스타일 가이드](web-design.md)에 화면별 설계, 사례와 팔레트 예시가 있다. [선택기](../../agent/defaults/manuals/web.mjs)는 요청한 화면의 용도와 표현 방식을 읽는다. 관련 단서가 없으면 웹 공통 지침만 적용한다. 하위 작업에도 메인의 구체적인 스타일을 전달한다. 예시는 빌드·장애 복구·검수 단계에서 생략하고 실제 검증 지침을 우선한다. 화면의 미감과 핵심 경로는 모델이 직접 확인해야 한다.

## 3D 근접·동작 검수

[자연 환경 검수](natural-scenes.md)는 요청에 등장한 식생·지형·접촉·텍스처를 선택한다. [표면과 광학](../../agent/defaults/manuals/quality/references/surface.md)은 일반 공간과 물·유리·젖은 소재 등을 다룰 때 참고한다. 충돌은 같은 위치와 시드에서 비접촉·접촉·이탈을 재현한다. 자동 이동만 실행했으면 해당 반응은 미검증으로 남긴다.

3D 공간의 자동 검수에는 `detail`을 사용한다. 게임은 기본 조작 검사와 게임 규칙을 확인하며 필요한 경우 별도로 `detail`을 사용할 수 있다. 개별 `landscape` 명령은 기존 두 장 검사를 유지한다.

| 화면 | 확인할 내용 |
|---|---|
| `start.jpg` | 전체 구성, 스케일, 사용자 시점과 첫 상태 |
| `upper.jpg` | 다른 각도의 윤곽, 구조적 연결과 가려진 영역 |
| `move.jpg` | 이동 후 가까운 질감과 주변 물체의 접촉 |
| `later.jpg` | 추가 조작 없이 시간만 흘렀을 때 요청한 대상의 변화와 안정성 |

측정 가능한 위치와 상태를 대조한다. 카메라가 실제로 움직였는지, 같은 대상을 비교하는지 먼저 확인한다. 조작법이 맞지 않으면 프로젝트에 맞는 검사로 보완한다. 정적인 작업에 임의의 애니메이션을 추가할 필요는 없다.

공간 검수의 최종 답변에는 네 점수와 함께 `근접 · 위치와 형태·재질 관찰`, `변화 · 조작 또는 시간에 따른 결과` 두 줄에 요청별 핵심 근거를 담는다. 필요한 장면을 확인하지 못하면 미검증으로 표시한다. 실행기는 화면과 보고 형식의 누락을 확인하고 모델이 실제 내용을 판단한다.

기존 `qwen manual cave`와 `qwen verify 폴더 cave`는 호환용 별칭이다. 후자의 파일명만 기존 방식으로 유지한다. [재질 적용 사례](../../agent/defaults/manuals/quality/references/cave.md)는 선택적으로 보는 예시이며 자동 지침이나 필수 검사 목록에 들어가지 않는다.

설치 환경을 복원할 때는 Qwen4 루트에서 `npm ci --prefix agent/visual --ignore-scripts`를 실행하고 Chrome을 확인한다. 권한 모드는 macOS 실행기에서 확인했다. 분야별 문서와 OS 매뉴얼의 macOS·Linux 선택은 이 권한 모드와 독립적이다.
