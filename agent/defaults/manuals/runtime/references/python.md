## Python
`python3 --version`과 pyproject.toml, requirements.txt, uv.lock을 확인한다. 프로젝트 전용 .venv가 있으면 재사용한다. 새 환경은 `python3 -m venv .venv`로 생성하고 `.venv/bin/python -m pip --version`으로 연결을 확인한다. uv 프로젝트는 잠금 파일과 uv sync 옵션을 따른다. 시스템 Python을 강제 변경하지 않는다. 패키지 import와 요청된 테스트를 같은 인터프리터로 확인한다.
