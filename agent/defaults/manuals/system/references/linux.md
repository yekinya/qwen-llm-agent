## Linux 전원과 서비스
대상에서 systemd와 logind가 실행 중인지 확인한다. `systemd-inhibit --list`로 잠금을 조회한다. 절전 방지 2시간 예시는 `systemd-inhibit --what=sleep:idle --mode=block --why=qwen sleep 7200`이다. 추적 가능한 백그라운드 작업과 잠금 소유자를 확인한다. 즉시 잠자기는 지원 호스트에서 명시적 요청 시 systemctl suspend를 사용한다. 서비스는 systemctl status 또는 systemctl --user status, 예약은 systemctl list-timers, 포트는 ss -ltnp를 사용한다. 컨테이너나 서비스 미지원 환경에서는 차단 사유를 보고한다.
