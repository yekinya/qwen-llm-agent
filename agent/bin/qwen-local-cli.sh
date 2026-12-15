#!/bin/bash
set -euo pipefail
agent_dir=$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
node_bin=$(command -v node) || { echo "Node.js가 필요합니다." >&2; exit 1; }
node_bin=$("$node_bin" -p 'process.execPath')
original_args=("$@")
workspace=''
tree=''
tree_type=auto
prepare_only=false
merge_tree=''
shared=''
extra_network=''
profile=developer
approval=on-request
while (( $# )); do
  case "$1" in
    --sandbox=*|--ask-for-approval=*) value=$1; shift; set -- "${value%%=*}" "${value#*=}" "$@" ;;
    --sandbox|-s|--ask-for-approval|-a)
      [[ $# -ge 2 ]] || { echo "$1 값이 필요합니다." >&2; exit 2; }
      case "$1" in
        -s|--sandbox) profile=$2 ;;
        *) approval=$2 ;;
      esac
      shift 2 ;;
    --prepare-only) prepare_only=true; shift ;;
    --workspace|--worktree|-w|--tree-type|--merge-tree|--mcp-port|--shared-session)
      [[ $# -ge 2 && -n $2 ]] || { echo "$1 뒤에 값을 입력하세요." >&2; exit 2; }
      case "$1" in
        --workspace) workspace=$2 ;;
        --tree-type) tree_type=$2 ;;
        --merge-tree) merge_tree=$2 ;;
        --shared-session) shared=$2 ;;
        --worktree|-w) tree=$2 ;;
        --mcp-port)
          [[ $2 =~ ^[0-9]{1,5}$ ]] && (( 10#$2 >= 1 && 10#$2 <= 65535 )) || { echo "잘못된 TCP 포트" >&2; exit 2; }
          extra_network+="(allow network-outbound (remote tcp \"localhost:$((10#$2))\"))"
          ;;
      esac
      shift 2 ;;
    --) shift; break ;;
    *) break ;;
  esac
done
case "$profile" in
  read-only|workspace-write|developer|danger-full-access) ;;
  *) echo "지원하는 샌드박스 · read-only | workspace-write | developer | danger-full-access" >&2; exit 2 ;;
esac
case "$approval" in
  untrusted|on-request|never) ;;
  *) echo "지원하는 승인 정책 · untrusted | on-request | never" >&2; exit 2 ;;
esac
if [[ -n $tree && $profile == danger-full-access ]]; then
  echo "전체 접근은 원본 격리를 위해 워크트리에서 사용할 수 없습니다." >&2; exit 2
fi
if [[ $profile == read-only && ( -n $merge_tree || $prepare_only == true ) ]]; then
  echo "읽기 전용으로는 버전을 생성하거나 병합할 수 없습니다." >&2; exit 2
fi

info_only=false
print_mode=false
for arg in "$@"; do
  case "$arg" in
    -h|--help|-v|-V|--version) info_only=true ;;
    -p|--print|--init-only|--sdk-url|--sdk-url=*) print_mode=true ;;
    -w|--worktree|--worktree=*) echo "--worktree 이름을 CLI 옵션 앞에 지정하세요." >&2; exit 2 ;;
  esac
done
case "${1-}" in
  help|agents|auth|doctor|install|mcp|plugin|plugins|setup-token|update|upgrade) print_mode=true ;;
esac
session_terminal=false
if [[ -t 0 && -t 1 && $info_only == false && $print_mode == false && $prepare_only == false && -z $merge_tree ]]; then
  session_terminal=true
fi
# Start a dormant host bridge for interactive sessions. The worktree manager opens its own session.
if [[ $session_terminal == true && -z ${QWEN4_MESSENGER_KEY-} && ( -z $tree || -n $shared || -n $extra_network || $profile != developer || $approval != on-request || $# -gt 0 ) ]]; then
  exec "$node_bin" "$agent_dir/messenger/gateway.mjs" "${original_args[@]}"
fi
if [[ $info_only == true ]]; then
  if [[ ${1-} == --help || ${1-} == -h ]]; then
    echo "Qwen 실행 옵션은 프롬프트 앞에 지정하세요. -s, --sandbox read-only|workspace-write|developer(기본)|danger-full-access"
    echo "-a, --ask-for-approval untrusted|on-request(기본)|never · /access 에서 조회 · 외부 파일 삭제는 항상 금지"
    echo "qwen verify [폴더 또는 로컬 URL] [website|game|landscape|detail] · 브라우저 검사"
    echo "사용법: qwen-local-cli.sh [--workspace 폴더] [--worktree 이름 --tree-type local|git] [--merge-tree 이름] [--mcp-port 포트] [--shared-session 이름] [CLI 옵션...]"
  fi
  workspace=${workspace:-$PWD}
elif [[ $session_terminal == true ]]; then
  if [[ ${TERM-} != dumb ]]; then
    # Erase the display and scrollback, then home the cursor before the banner.
    printf '\033[2J\033[3J\033[H'
  fi
  "$node_bin" "$agent_dir/fox.mjs"
fi
if [[ -z $workspace ]]; then
  if [[ ! -t 0 ]]; then
    echo "비대화형 실행에서는 --workspace 작업폴더를 지정하세요." >&2
    exit 2
  fi
  printf '작업 폴더 [기본값 %s]: ' "$PWD" >&2
  IFS= read -r workspace || exit 1
  workspace=${workspace:-$PWD}
fi
case "$workspace" in
  '~') workspace=$HOME ;;
  '~/'*) workspace="$HOME/${workspace:2}" ;;
esac
cd -P -- "$workspace" || { echo "작업 폴더를 열 수 없습니다." >&2; exit 2; }
workspace=$(pwd -P)
terminal_device=$(/usr/bin/tty 2>/dev/null) || terminal_device=/dev/null
project="$workspace"
sandbox_root="$workspace"
if [[ -d $workspace/work && -f $workspace/.ready && $workspace =~ /([.]agent/worktree|[.]qwen-worktrees)/[^/]+$ ]]; then
  cd -P -- "$workspace/work"
  workspace=$PWD
fi
if [[ $info_only == false && -z $tree && $workspace =~ ^(.+)/([.]agent/worktree|[.]qwen-worktrees)/([a-zA-Z0-9][a-zA-Z0-9._-]*)/work$ && -f ${workspace%/work}/.ready ]]; then
  project=${BASH_REMATCH[1]}
  tree=${BASH_REMATCH[3]}
  workspace=$project
  cd -P -- "$project"
fi
journal_rules='(allow mach-lookup (global-name "com.apple.FSEvents"))'
if [[ -n $merge_tree ]]; then
  [[ -z $tree ]] || { echo "병합은 메인에서 실행하세요." >&2; exit 2; }
  exec /usr/bin/sandbox-exec -D "WORKSPACE=$workspace" -D "AGENT=$agent_dir" -D "NODE=$node_bin" -D "TTY=$terminal_device" \
    -p "$(cat "$agent_dir/workspace.sb")$journal_rules" /Library/Developer/CommandLineTools/usr/bin/python3 -IB "$agent_dir/merge-tree.py" "$merge_tree"
fi
if [[ -n $tree && $info_only == false ]]; then
  /usr/bin/python3 -IB "$agent_dir/storage-layout.py" "$workspace"
  [[ $tree =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$ ]] || { echo "잘못된 워크트리 이름" >&2; exit 2; }
  preparation_profile="$(cat "$agent_dir/workspace.sb")"'
(deny file-write* (require-all (subpath (param "WORKSPACE"))
  (require-not (require-any (literal (string-append (param "WORKSPACE") "/.agent"))
                           (subpath (param "LEGACY"))
                           (subpath (string-append (param "WORKSPACE") "/.agent-local/tmp"))
                           (subpath (string-append (param "WORKSPACE") "/.agent/worktree"))))))'
  sandbox_root=$(/usr/bin/env -i PATH=/Library/Developer/CommandLineTools/usr/bin:/usr/bin:/bin LANG="${LANG:-en_US.UTF-8}" \
    /usr/bin/sandbox-exec -D "WORKSPACE=$workspace" -D "AGENT=$agent_dir" -D "NODE=$node_bin" \
      -D "LEGACY=$workspace/.qwen-worktrees/$tree" -D "TTY=$terminal_device" -p "$preparation_profile$journal_rules" \
      /Library/Developer/CommandLineTools/usr/bin/python3 -IB "$agent_dir/prepare-tree.py" "$tree" "$tree_type")
  [[ $sandbox_root == "$workspace/.agent/worktree/$tree" || $sandbox_root == "$workspace/.qwen-worktrees/$tree" ]] || exit 2
  if [[ $prepare_only == true ]]; then echo "$sandbox_root/work"; exit 0; fi
  if [[ $# == 0 && -z $shared && -z $extra_network && $profile == developer && $approval == on-request && -t 0 && -t 1 ]]; then
    exec /usr/bin/python3 -IB "$agent_dir/tree-screen.py" attach "$project" "$tree"
  fi
  cd -P -- "$sandbox_root/work"
  [[ $PWD == "$sandbox_root/work" ]] || exit 2
  workspace=$PWD
  sandbox_root=$workspace
fi
if [[ $session_terminal == true ]]; then
  printf '작업 폴더  %s\n모델 서버  http://127.0.0.1:40401\n\n' "$workspace"
fi
if [[ $info_only == false && ${1-} != mcp && ${1-} != plugin && ${1-} != agents ]]; then
  /usr/bin/python3 -IB "$agent_dir/ensure-server.py"
fi
if [[ $info_only == false ]]; then
  /usr/bin/python3 -IB "$agent_dir/storage-layout.py" "$workspace"
fi
state="$workspace/.agent/cli"
scratch="$workspace/.agent-local"
session_env=("TERM=${TERM:-xterm-256color}" "LANG=${LANG:-en_US.UTF-8}")
if [[ ${QWEN4_MESSENGER_PORT-} =~ ^[0-9]{1,5}$ && ${QWEN4_MESSENGER_KEY-} =~ ^[0-9a-f]{64}$ ]]; then
  if [[ ${QWEN4_MESSENGER_DORMANT-} == 1 ]]; then session_env+=("QWEN4_MESSENGER_DORMANT=1"); fi
  session_env+=("QWEN4_MESSENGER_PORT=$QWEN4_MESSENGER_PORT" "QWEN4_MESSENGER_KEY=$QWEN4_MESSENGER_KEY")
fi
if [[ -n $shared ]]; then session_env+=("QWEN4_SHARED_SESSION=$shared"); fi
if [[ -n ${NO_COLOR+x} ]]; then session_env+=("NO_COLOR=$NO_COLOR"); fi
sandbox_command=(/usr/bin/sandbox-exec)
# workspace.sb alone is also used to prepare and merge versions. Grant tool
# access only to the CLI, without extending its write or unlink permissions.
cli_profile="$(cat "$agent_dir/workspace.sb")"
status_rules=''
session_env+=("QWEN4_SANDBOX_MODE=$profile" "QWEN4_APPROVAL=$approval")
# The separate read-only MCP server only exports the selected project.
if [[ ${1-} != mcp || ${2-} != serve ]]; then
  if [[ $profile == developer || $profile == danger-full-access ]]; then
    cli_profile+=$'\n'"$(cat "$agent_dir/tool-access.sb")"
    cli_profile+=$'\n(allow network-bind network-inbound (local tcp "localhost:*"))'
  else
    cli_profile+=$'\n'"$(grep -v '^(allow network-outbound)' "$agent_dir/tool-access.sb")"
  fi
  if [[ $profile == read-only ]]; then
    # The runtime owns its project-local journal and caches even in read-only mode.
    cli_profile+=$'\n(deny file-write* (require-all (subpath (param "WORKSPACE")) (require-not (subpath (string-append (param "WORKSPACE") "/.agent"))) (require-not (subpath (string-append (param "WORKSPACE") "/.agent-local")))))'
  elif [[ $profile == danger-full-access ]]; then
    [[ -z $tree ]] || { echo "워크트리 전체 접근 불가" >&2; exit 2; }
    cli_profile+=$'\n(allow file-write* network*)'
  fi
  session_env+=("QWEN4_TOOL_ACCESS=1")
fi

if [[ $info_only == false && ${1-} != mcp && ${1-} != plugin && ${1-} != agents ]]; then
  channel=$(/Library/Developer/CommandLineTools/usr/bin/python3 -IB "$agent_dir/thread-registry.py" "$project")
  sandbox_command=(/Library/Developer/CommandLineTools/usr/bin/python3 -IB "$agent_dir/session-host.py" "${sandbox_command[@]}")
  registry="$project/.agent/threads"
  session_env+=("QWEN4_PROJECT=$project" "QWEN4_LOCAL_POLICY=workspace" "QWEN4_THREAD_DIR=$registry/$channel" "QWEN4_TREE=$tree")
  status_rules='(allow file-read-metadata (path-ancestors (param "STATUS"))) 
(allow file-read-metadata (subpath (param "STATUS")))
(allow file-read-data (literal (param "STATUS"))
  (require-all (subpath (param "STATUS")) (regex #"/[0-9a-f]+/status[.]json$")))
(allow file-read-metadata (path-ancestors (param "LEARNING")) (subpath (param "LEARNING")))
(allow file-read-data (require-all (subpath (param "LEARNING")) (regex #"/[^/]+[.]noindex/(plan|key|review)-[^/]+[.]json$")))'
  if [[ -L $project/.agent/history.noindex && $(readlink "$project/.agent/history.noindex") == 이력.noindex ]]; then
    status_rules+='(allow file-read-metadata (subpath (string-append (param "MAIN") "/.agent/이력.noindex")))
(allow file-read-data (require-all (subpath (string-append (param "MAIN") "/.agent/이력.noindex")) (regex #"/(plan|key|review)-[^/]+[.]json$")))'
  fi
  if [[ -z $tree ]]; then
    status_rules+="$journal_rules"
  elif [[ -f ${workspace%/work}/tree.json ]] && /usr/bin/python3 -IB -c 'import json,sys; sys.exit(json.load(open(sys.argv[1]))["type"] != "local")' "${workspace%/work}/tree.json"; then
    session_env+=("QWEN4_MAIN_READ_ROOT=$project" "GIT_CEILING_DIRECTORIES=${workspace%/work}")
    status_rules+='(allow file-read* (require-all (subpath (param "MAIN"))
      (require-not (require-any (subpath (string-append (param "MAIN") "/.agent"))
        (subpath (string-append (param "MAIN") "/.agent-local")) (subpath (string-append (param "MAIN") "/.qwen-local")) (subpath (string-append (param "MAIN") "/.qwen-worktrees"))
        (subpath (string-append (param "MAIN") "/.git"))))))'
  fi
  if [[ -n $tree && $shared == worktree ]]; then
    session_env+=("QWEN4_TASK_INBOX=${workspace%/work}/tasks")
    status_rules+='(allow file-read* (subpath (param "INBOX")))'
  fi
  profile_args=(-D "INBOX=${workspace%/work}/tasks" -D "MAIN=$project" -D "STATUS=$registry" -D "LEARNING=$project/.agent/history.noindex")
else
  profile_args=()
fi
# Seatbelt rules apply to every descendant including /bin/rm, shell scripts,
# interpreters and hooks. Reassert these after every broader allow rule.
guards='(deny file-write-unlink file-link (require-not (subpath (param "WORKSPACE"))))
(deny file-write-unlink (literal (param "WORKSPACE")))'
profile_args+=(-D "PROTECTED_PROJECT=$project" -p "$cli_profile$extra_network$status_rules"$'\n'"$guards")
# Keep the terminal's version-manager paths and global bin directories.
# Do not import arbitrary environment variables into the model process.
login_home=${HOME:-$(/usr/bin/python3 -IB -c 'import os,pwd; print(pwd.getpwuid(os.getuid()).pw_dir)')}
tool_path="$agent_dir/bin:$PATH:/opt/homebrew/bin:/usr/local/bin:$login_home/.local/bin:${node_bin%/*}:/Library/Developer/CommandLineTools/usr/bin:/usr/bin:/bin"
# Skip xcrun shims that write to global caches even with a project TMPDIR.
tool_path=${tool_path/:\/usr\/bin:/:\/Library\/Developer\/CommandLineTools\/usr\/bin:\/usr\/bin:}
exec /usr/bin/env -i "${session_env[@]}" \
  PATH="$tool_path" SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk \
  DEVELOPER_DIR=/Library/Developer/CommandLineTools HOME="$login_home" TMPDIR="$scratch/tmp" TMP="$scratch/tmp" TEMP="$scratch/tmp" SHELL=/bin/bash OPENSSL_CONF=/dev/null \
  QWEN4_STATE_DIR="$state" AGENT_BUILD_DIR="$scratch/build" XDG_CACHE_HOME="$scratch/.cache" npm_config_cache="$scratch/.npm" \
  CARGO_TARGET_DIR="$scratch/build/cargo" GRADLE_USER_HOME="$scratch/.gradle" GOCACHE="$scratch/.cache/go-build" PYTHONPYCACHEPREFIX="$scratch/.cache/pycache" \
  CLAUDE_CODE_TMPDIR="$scratch/tmp" QWEN4_SANDBOX_ROOT="$sandbox_root" QWEN4_WORKSPACE="$workspace" \
  "${sandbox_command[@]}" -D "WORKSPACE=$sandbox_root" -D "AGENT=$agent_dir" \
    -D "NODE=$node_bin" -D "TTY=$terminal_device" "${profile_args[@]}" \
    "$node_bin" "$agent_dir/launch.mjs" "$@"
