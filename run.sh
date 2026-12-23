#!/bin/bash
set -euo pipefail

root="$(cd -P "$(dirname "$0")" && pwd -P)"
mode="${1:-serve}"
if (( $# > 0 )); then shift; fi

case "$mode" in
  agent)
    if [[ ${1-} == --workspace ]]; then
      exec "$root/agent/bin/qwen-local-cli.sh" "$@"
    fi
    exec "$root/agent/bin/qwen-local-cli.sh" --workspace "$PWD" "$@"
    ;;
  engine|model|stop)
    exec /usr/bin/python3 -IB "$root/agent/model/ensure-server.py" "$mode" "$@"
    ;;
  serve)
    [[ $# == 0 ]] || { echo '엔진 인자는 config/models.json에서 설정하세요.' >&2; exit 2; }
    exec /usr/bin/python3 -IB "$root/agent/model/ensure-server.py"
    ;;
  chat)
    exec "$root/agent/bin/qwen-local-cli.sh" --workspace "$PWD" --tools "" "$@"
    ;;
  *)
    echo "사용법: $0 [serve|chat|agent|model|engine|stop] [옵션 ...]" >&2
    exit 2
    ;;
esac
