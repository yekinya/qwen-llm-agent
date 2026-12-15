#!/bin/sh
set -eu
cd "$(dirname "$0")"
agent_dir=$(cd .. && pwd -P)
local_rust="$agent_dir/../.agent-local/toolchains/rust"
if ! command -v cargo >/dev/null 2>&1 && [ -x "$local_rust/cargo/bin/cargo" ]; then
  export CARGO_HOME="$local_rust/cargo" RUSTUP_HOME="$local_rust/rustup"
  export PATH="$CARGO_HOME/bin:$PATH"
fi
export CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-"$agent_dir/../.agent-local/build/native"}
cargo build --locked --release
stage=$(mktemp -d "$agent_dir/bin/.native-build.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
install -m 755 "$CARGO_TARGET_DIR/release/liblocal_agent_native.dylib" "$stage/agent-native.node"
install -m 755 "$CARGO_TARGET_DIR/release/agent-hook" "$stage/agent-hook"
mv -f "$stage/agent-native.node" "$agent_dir/bin/agent-native.node"
mv -f "$stage/agent-hook" "$agent_dir/bin/agent-hook"
