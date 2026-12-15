# Qwen4 프로젝트 안내

프로젝트 루트는 이 파일이 있는 `qwen4/`다. 브라우저 채팅과 로컬 CLI 에이전트가 같은 Qwen4 추론 서버를 사용할 수 있다.

| 문서 | 참고할 내용 |
|---|---|
| [도메인](doc/domain/identity.md) | 프로젝트 목적, 사용자와 작업 폴더의 의미 |
| [아키텍처](doc/tech/architecture.md) | 채팅·CLI 구성, Hermes 기술 스택, 메신저 게이트웨이, 구동 사양 |
| [개발 및 실행](doc/tech/guide-dev.md) | `qwen` 실행, Slack·Telegram 세션 구독, 워크트리, 서버 점검, 번들 재빌드 |
| [공통 매뉴얼과 결과 조회](doc/tech/common-manuals.md) | macOS·Linux 대상 선택, Git·도구·환경별 로딩, 실행 근거와 실패 보고 |
| [실행 권한과 창작물 검수](doc/tech/visual-quality.md) | 샌드박스·승인 모드, 분야별 가이드, 브라우저 검사와 완료 조건 |
| [웹 스타일 가이드](doc/tech/web-design.md) | B2B 업무 화면, B2C 아트 디렉션 여섯 유형, 색상·조판·배치와 코드 예시 |
| [3D 자연 환경 검수](doc/tech/natural-scenes.md) | 식생과 지형, 텍스처 제작, 접촉·비산·회복 비교 |
| [CLI 에이전트](doc/cli-agent.md) | 메인·하위 에이전트, 설계 결정, 삭제 권한, 지식 자산·속도·품질 평가 |
| [Qwen·Splash 요청 추적](doc/diagnostics/qwen-splash-agent.md) | 함수별 경로, 네이티브 추론, 병렬 에이전트·컨텍스트 압축 Mermaid |
| [메인 장애 진단과 복구](doc/tech/incident-recovery.md) | 수동 진단, 5분 무진척 판정, 하위 장애 인계와 재시도 제한 |
| [모델 설치 정보](README.md) | 가중치 파일의 이름·용량과 배포 출처 |
| [OpenClaude 구성](agent/README.md) | 소스 출처, 다른 CLI와의 구조 비교, 검증 결과 |
| [소스 복원과 빌드](BUILD.md) | 고정된 외부 소스에 변경분 적용, 로컬 도구 빌드와 검증 |
