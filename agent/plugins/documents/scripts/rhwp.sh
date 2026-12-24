#!/bin/sh
# Keep changes in a separate checkout. Never reset, switch or overwrite it.
set -eu
cd "$(dirname "$0")/.."
src=.local/rhwp
rev=c5208776a4d6c53eb228ad240a5253f79934eb19
if [ ! -d "$src" ]; then
  mkdir -p .local
  git clone --filter=blob:none --no-checkout --depth 1 --branch v0.9.2 https://github.com/edwardkim/rhwp.git "$src"
  git -C "$src" sparse-checkout set src vendor scripts data assets crates tools bindings/Native saved
  git -C "$src" checkout --detach "$rev"
fi
git -C "$src" merge-base --is-ancestor "$rev" HEAD || { echo "Check rhwp source revision" >&2; exit 1; }
git -C "$src" status --short --branch
case "$1" in
  source) echo "$src" ;;
  build)
    if [ -x "$PWD/.local/toolchain/cargo/bin/wasm-pack" ]; then
      export CARGO_HOME="$PWD/.local/toolchain/cargo"
      export RUSTUP_HOME="$PWD/.local/toolchain/rustup"
      export PATH="$CARGO_HOME/bin:$PATH"
    fi
    cd "$src"
    for bin in cargo wasm-pack; do
      command -v "$bin" >/dev/null || { echo "Missing $bin. See README.md." >&2; exit 1; }
    done
    sh scripts/wasm-pack-locked.sh --target web --release --out-dir qwen-pkg
    ;;
  *) exit 2 ;;
esac
