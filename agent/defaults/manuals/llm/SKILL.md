---
name: llm
description: 외부 LLM의 CLI와 로컬 추론 서버, 구독 인증, 모델 호출을 구분한다.
---

# 외부 모델 위임
- 로컬 Qwen의 OpenAI 호환 주소와 외부 서비스의 인증은 별개다. 실행 파일, --version, 하위 명령 --help를 먼저 확인한다. 토큰이나 auth.json을 열거나 복사하지 않는다. 구독 요청을 유료 API 키 방식으로 바꾸지 않는다.
- Codex는 `codex login status`로 인증 방식만 확인한다. 미로그인이면 사용자 로그인 단계를 설명한다. `codex exec --help`에 있는 옵션으로 요청 1건을 stdin에 전달한다. 예시는 `codex exec --json --sandbox read-only -`이다. 프롬프트에 셸 문자열을 삽입하지 않는다. 명시적 비저장소 작업에서만 Git 확인 옵션을 검토한다.
- codex mcp와 Codex를 MCP 서버로 실행하는 기능은 다르다. 설치본에 없는 mcp-server를 설정하지 않는다. Claude Code와 Gemini CLI는 설치본의 비대화형 옵션을 확인한다. Ollama는 로컬 모델 목록과 서버 주소부터 검사한다.
- EPERM이면 실행 환경과 상태 저장 경로를 확인한다. 승인 없이 다른 데몬에 연결하거나 샌드박스를 해제하지 않는다. 본 요청의 완료 이벤트, 정상 종료와 실제 응답을 확인한다. 동일한 유료 호출을 무조건 재시도하지 않는다.
