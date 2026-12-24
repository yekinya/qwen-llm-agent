# Geurim Agent 프로젝트 안내

프로젝트 루트는 이 파일이 있는 `geurim-agent/`다. CLI 세션과 허브는 유닉스 소켓으로 모델 게이트웨이에 연결한다. 기본 모델은 Qwen4이고 `qwen model status`로 확인한다.

| 문서 | 참고할 내용 |
|---|---|
| [도메인](doc/domain/identity.md) | 프로젝트 목적, 사용자와 작업 폴더의 의미 |
| [아키텍처](doc/tech/architecture.md) | 채팅·CLI 구성, Hermes 기술 스택, 메신저 게이트웨이, 구동 사양 |
| [허브 아키텍처와 플러그인 규약](doc/tech/hub-architecture.md) | qwen 주도 방사형 구조, 앱 MCP 계약, 위반 감사와 전환 단계, 검수 항목 |
| [개발 및 실행](doc/tech/guide-dev.md) | `qwen` 실행, Slack·Telegram 세션 구독, 워크트리, 서버 점검, 번들 재빌드 |
| [모델 소켓 프로토콜](doc/tech/model-protocol.md) | 프레임과 업무코드, PID 인증, 키 교체, 메모리 모드와 검수 |
| [에이전트 하네스](doc/tech/harness.md) | 로컬 모델 프로필, 위키 절차별 배정·선후관계와 외부 에이전트 비교 |
| [로컬 지식 검색](doc/tech/knowledge.md) | 작업 유형별 계획, Markdown 위키, 자동 색인, 후보 선별, 신선도와 사용자 평가 |
| [작업 계획과 실무 위키](doc/tech/wiki-library.md) | 언어·프레임워크별 목차, 원문 검색, 코드 안티패턴과 검증 근거 |
| [시각 디자인 위키](doc/tech/design-wiki.md) | 업무용·소비자용 웹, PDF, 통계와 실제 검수 예시 |
| [공통 매뉴얼과 결과 조회](doc/tech/common-manuals.md) | macOS·Linux 대상 선택, Git·도구·환경별 로딩, 실행 근거와 실패 보고 |
| [오너 말투와 성향 점수카드](doc/tech/persona.md) | 오너 발화 신호, 작업별 강화·완화, 최종 보정, 개인 저장소와 명령 |
| [개인정보와 웹 읽기](doc/tech/privacy.md) | 개인 암호화 저장소, 입력 치환, 위험도와 한 번의 로그인 |
| [개인 데스크탑 작업](doc/tech/desktop.md) | 세션 복원과 보류 단계 재개, 표시·저장, 관심사·일정 알림, 플러그인 권한 |
| [실행 권한과 창작물 검수](doc/tech/visual-quality.md) | 샌드박스·승인 모드, 분야별 가이드, 브라우저 검사와 완료 조건 |
| [웹 스타일 가이드](doc/tech/web-design.md) | B2B 업무 화면, B2C 아트 디렉션 여섯 유형, 색상·조판·배치와 코드 예시 |
| [3D 자연 환경 검수](doc/tech/natural-scenes.md) | 식생과 지형, 텍스처 제작, 접촉·비산·회복 비교 |
| [CLI 에이전트](doc/cli-agent.md) | 메인·하위 에이전트, 설계 결정, 삭제 권한, 지식 자산·속도·품질 평가 |
| [Qwen·Splash 요청 추적](doc/diagnostics/qwen-splash-agent.md) | 함수별 경로, 네이티브 추론, 병렬 에이전트·컨텍스트 압축 Mermaid |
| [메인 장애 진단과 복구](doc/tech/incident-recovery.md) | 수동 진단, 5분 무진척 판정, 하위 장애 인계와 재시도 제한 |
| [모델 설치 정보](README.md) | 가중치 파일의 이름·용량과 배포 출처 |
| [OpenClaude 구성](agent/README.md) | 소스 출처, 다른 CLI와의 구조 비교, 검증 결과 |
| [소스 복원과 빌드](BUILD.md) | 고정된 외부 소스에 변경분 적용, 로컬 도구 빌드와 검증 |
