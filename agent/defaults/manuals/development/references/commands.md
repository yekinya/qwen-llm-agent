## 명령 선택표
한 모듈에 맞는 행만 쓴다. D는 확인한 모듈, B는 빌드 폴더다. 호출마다 실제 경로로 치환해 인용한다. 실행 전 프로젝트의 정의·스크립트와 `command -v`로 도구를 확인한다. 설치·다운로드·배포 권한은 별개다.

| 발견한 근거 | 선택할 명령과 검사 |
|---|---|
| Makefile | 기본 목표와 의존성을 읽고 `make -C "D" 목표`를 쓴다. clean, install, run을 임의로 붙이지 않는다. |
| CMakeLists.txt | 프리셋이 있으면 우선한다. 새 구성이 필요하면 `cmake -S "D" -B "B"`, 빌드는 `cmake --build "B"`, 등록된 테스트는 `ctest --test-dir "B" --output-on-failure`로 구분한다. |
| package.json | 잠금 파일과 packageManager에 맞춰 scripts를 읽는다. npm 프로젝트 예시는 `npm --prefix "D" run build`, `npm --prefix "D" test`다. 실제 정의된 항목만 쓴다. |
| pyproject.toml·requirements | 모듈에서 선택한 환경의 Python을 사용한다. pytest 프로젝트면 `python -m pytest 테스트경로`, unittest면 `python -m unittest discover`를 쓴다. |
| gradlew·mvnw | 모듈에서 기존 래퍼와 정의된 작업을 사용한다. 예시는 `./gradlew test`, `./mvnw test`다. |
| go.mod·Cargo.toml·.csproj | 해당 모듈에서 각각 `go test ./...`, `cargo test`, `dotnet test`를 선택한다. |
| 다른 도구·모노레포 | 워크스페이스 설정과 CI의 대상 지정법, 래퍼 도움말을 따른다. 정의가 없으면 추측한 스크립트를 반복하지 않는다. |

생성기와 소비 앱이 분리돼 있으면 생성기 빌드 → 승인 범위의 생성 → 산출물 내용·경로 확인 → 소비 앱 실행 순으로 연결한다.
