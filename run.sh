#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
mode="${1:-serve}"
if (( $# > 0 )); then shift; fi
default_context=500000

model_args=(
  --model "$root/models/Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf"
  --mmproj "$root/models/mmproj-Qwen4-35B-A3B-Q8_0.gguf"
  --ctx-size "$default_context"
  --offline
  --reasoning off
  --chat-template-kwargs '{"reasoning_effort":"off"}'
)

case "$mode" in
  agent)
    if [[ ${1-} == --workspace ]]; then
      exec "$root/agent/bin/qwen-local-cli.sh" "$@"
    fi
    exec "$root/agent/bin/qwen-local-cli.sh" --workspace "$PWD" "$@"
    ;;
  engine|stop)
    exec /usr/bin/python3 -IB "$root/agent/ensure-server.py" "$mode" "$@"
    ;;
  serve|chat)
    engine=$(<"$root/runtime/engine")
    if [[ $mode == serve ]]; then engine=${QWEN4_SERVE_ENGINE:-$engine}; fi
    case "$engine" in
      splash)
        if [[ $mode == chat ]]; then
          /usr/bin/python3 -IB "$root/agent/ensure-server.py"
          # Splash lists the canonical ID and its qwen4 alias for the same model.
          # Supply the first selection when scripts provide stdin as chat input.
          if [[ ! -t 0 ]]; then
            exec "$root/runtime/llama-cli" --server-base http://127.0.0.1:40401 --reasoning off "$@" < <(printf '1\n'; cat)
          fi
          exec "$root/runtime/llama-cli" --server-base http://127.0.0.1:40401 --reasoning off "$@"
        fi
        splash_bin=$(command -v splash || true)
        if [[ -z $splash_bin && -x /opt/homebrew/bin/splash ]]; then splash_bin=/opt/homebrew/bin/splash; fi
        [[ -x $splash_bin ]] || { echo "Splash 실행 파일이 필요합니다. brew install incoai/tap/splash" >&2; exit 1; }
        extra=()
        for arg in "$@"; do
          case "$arg" in
            --ctx-size) extra+=(--max-context) ;;
            --ctx-size=*) extra+=("--max-context=${arg#*=}") ;;
            --no-ui) extra+=(--no-webui) ;;
            *) extra+=("$arg") ;;
          esac
        done
        exec "$splash_bin" serve --model local/Qwen4-35B-A3B-Q4_K_M --served-model-name qwen4 \
          --model-dir "$root/models/Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf" \
          --draft-model "$root/models/Qwen4-35B-A3B-DFlash2" \
          --mmproj "$root/models/mmproj-Qwen4-35B-A3B-BF16.gguf" \
          --host 127.0.0.1 --port 40401 --max-context "$default_context" --max-concurrent-requests "${QWEN4_SPLASH_CONCURRENCY:-2}" \
          --default-reasoning-effort none --idle-release 300 --offline ${extra[@]+"${extra[@]}"}
        ;;
      llama) ;;
      *) echo "알 수 없는 엔진: $engine" >&2; exit 2 ;;
    esac
    if [[ $mode == chat ]]; then exec "$root/runtime/llama-cli" "${model_args[@]}" "$@"; fi
    exec "$root/runtime/llama-server" "${model_args[@]}" \
      --alias qwen4 --host 127.0.0.1 --port 40401 --parallel 1 \
      --sleep-idle-seconds 300 --ui-config-file "$root/runtime/qwen-ui.json" "$@"
    ;;
  *)
    echo "사용법: $0 [serve|chat|agent|engine|stop] [옵션 ...]" >&2
    exit 2
    ;;
esac
