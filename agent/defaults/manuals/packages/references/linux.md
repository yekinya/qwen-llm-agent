## Linux 패키지
- 대상의 /etc/os-release에서 ID와 ID_LIKE를 확인한다. 배포판 후보와 실제 설치된 관리자가 일치할 때만 아래 절차를 따른다. 관리자 권한이나 전체 업그레이드를 가정하지 않는다.
- Debian·Ubuntu는 `apt-cache policy 이름`으로 후보를 확인하고 승인된 경우 `apt install 이름`을 사용한다. 설치 결과는 `dpkg-query -W 이름`으로 확인한다.
- Fedora·RHEL은 `dnf info 이름`, `dnf install 이름`, `rpm -q 이름`으로 확인한다.
- Arch는 `pacman -Si 이름`, `pacman -S 이름`, `pacman -Q 이름`을 사용한다. Alpine은 `apk policy 이름`, `apk add 이름`, `apk info -e 이름`을 사용한다.
- 사용자가 다른 관리자를 지정했다면 임의 변경하지 않는다. 패키지 DB, 실행 경로, 실행 버전을 대조한다.
