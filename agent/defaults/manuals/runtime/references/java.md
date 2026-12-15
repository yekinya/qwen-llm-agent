## JVM
- `command -v java`, `java -version`, `javac -version`과 JAVA_HOME을 대조한다. JRE와 JDK를 구분하고 gradlew 또는 mvnw가 있으면 해당 래퍼의 --version으로 실제 JVM을 확인한다.
- 버전 지정 설치는 선택한 패키지 관리자에서 해당 주 버전과 CPU 지원을 먼저 확인한다. 원본을 찾을 수 없으면 그 사실을 남긴다. 직접 받은 압축 파일은 패키지 관리자 설치로 집계하지 않는다.
- 절대 경로가 필요하면 `java -XshowSettings:properties -version`의 java.home과 실제 javac의 위치를 비교한다. 여러 버전이 있으면 현재 선택된 버전과 요청 버전을 각각 보고한다.
