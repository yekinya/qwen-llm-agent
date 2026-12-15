## macOS 패키지
- `command -v brew`, `brew --prefix`, `brew config`로 활성 설치를 확인한다. Apple Silicon과 Intel 설치 경로를 혼동하지 않는다. 경로를 고정하지 않는다.
- `brew search 이름`과 `brew info 이름`으로 formula와 cask, 버전 존재를 구분한다. 허용된 경우에만 `brew install 이름` 또는 `brew install --cask 이름`을 사용한다. 버전이 없으면 다른 버전이나 압축 파일을 같은 결과로 처리하지 않는다.
- `brew list --versions 이름`, `brew --prefix 이름`과 실제 명령 --version을 확인한다. JDK는 `/usr/libexec/java_home -V`의 등록 목록과 JAVA_HOME도 대조한다. 프로젝트 전용 샌드박스에서 외부 쓰기가 거절되면 차단된 경로와 상태를 보고한다.
