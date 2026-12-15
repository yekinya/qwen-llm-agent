## macOS 전원과 서비스
`pmset -g assertions`로 현재 전원 잠금을 확인한다. 유휴 절전 방지 2시간 예시는 `caffeinate -i -t 7200`이다. 화면 유지가 필요할 때만 -d를 추가한다. 긴 작업은 추적 가능한 백그라운드 실행으로 시작하고 PID와 잠금 상태를 확인한다. 종료는 해당 PID에만 한다. 즉시 잠자기 요청에는 pmset sleepnow를 사용한다. 사용자 서비스는 launchctl print gui/UID/라벨로 먼저 조회한다. 점유 포트는 lsof -nP -iTCP:포트로 검사한다.
