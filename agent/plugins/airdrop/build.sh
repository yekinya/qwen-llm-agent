#!/bin/bash
# Builds the AirDrop command from the bundled source into bin/airdrop (needs the Xcode command line tools).
set -euo pipefail
here=$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
work=${TMPDIR:-/tmp}/qwen-airdrop-build
rm -rf "$work"; cp -R "$here/source" "$work"
(cd "$work" && swift build -c release --disable-sandbox)
install -m 755 "$work/.build/release/airdrop" "$here/bin/airdrop"
rm -rf "$work"
echo "airdrop 빌드 완료 · $here/bin/airdrop"
