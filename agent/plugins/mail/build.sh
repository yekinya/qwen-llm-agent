#!/bin/bash
# Run explicitly outside a model session. Never reset an existing source tree.
set -euo pipefail
cd "$(dirname "$0")"
[[ -z ${QWEN4_INSPECT_ENDPOINT:-} && -z ${QWEN4_SANDBOX_MODE:-} ]] || exit 1
rev=ec47a7a5095bb5deffc24e9b6812e39107508dbe
profile=${MAIL_PROFILE:-default}
case "$profile" in
  default) ;;
  test)
    [[ $(uname -s) == Darwin && -d .local/velo ]] || {
      echo '테스트 빌드는 macOS의 로컬 소스 트리가 필요합니다.' >&2; exit 2; }
    export CARGO_NET_OFFLINE=true npm_config_offline=true
    ;;
  *) echo '알 수 없는 메일 빌드 프로필입니다.' >&2; exit 2 ;;
esac
mkdir -p .local
if [[ ! -e .local/velo ]]; then
  git init -q .local/velo
  git -C .local/velo fetch --depth=1 https://github.com/avihaymenahem/velo.git "$rev"
  git -C .local/velo checkout --detach FETCH_HEAD
fi
cd .local/velo
[[ $(git rev-parse HEAD) == "$rev" ]] || { echo '메일 원본 버전을 확인하세요.' >&2; exit 1; }
# Allow an in-progress test checkout before the maintainer refreshes velo.patch.
if git apply --check ../../velo.patch 2>/dev/null; then
  git apply ../../velo.patch
elif [[ $profile != test ]]; then
  git apply --reverse --check ../../velo.patch
fi
if [[ $profile == test ]]; then
  [[ -f src-tauri/src/mail_cli.rs ]] && grep -Fq 'load_key(identifier,' src-tauri/src/qwen.rs || {
    echo '테스트 키 분리 코드가 필요합니다.' >&2; exit 1; }
fi
case "$(uname -s)" in
  Darwin) export OPENSSL_DIR="$(brew --prefix openssl@3)" ;;
  Linux) command -v secret-tool >/dev/null ;;
  *) exit 2 ;;
esac
# The SQL plugin opens a pool of up to 10 connections, but the app runs
# BEGIN, its writes and COMMIT as separate calls. Once the pool grows they land
# on different connections, one keeps the write lock open and every later write
# fails after the busy timeout. Build against a copy limited to one connection.
rm -f ../.cargo/config.toml
if [[ $profile != test ]]; then (cd src-tauri && cargo fetch -q); fi
sql=$(ls -d "${CARGO_HOME:-$HOME/.cargo}"/registry/src/*/tauri-plugin-sql-2.3.2 | head -1)
[[ -d $sql ]] || { echo 'SQL 플러그인 원본을 찾지 못했습니다.' >&2; exit 1; }
rm -rf ../tauri-plugin-sql
cp -R "$sql" ../tauri-plugin-sql
chmod -R u+w ../tauri-plugin-sql
python3 -I - ../tauri-plugin-sql/src/wrapper.rs <<'PY'
import sys
path=sys.argv[1]
text=open(path,encoding='utf8').read()
anchor='Ok(Self::Sqlite(Pool::connect(conn_url).await?))'
if text.count(anchor)!=1: sys.exit('SQL 플러그인 연결 위치가 바뀌었습니다.')
open(path,'w',encoding='utf8').write(text.replace(anchor,
  'Ok(Self::Sqlite(sqlx::pool::PoolOptions::<Sqlite>::new().max_connections(1).connect(conn_url).await?))'))
PY
mkdir -p ../.cargo
printf '[patch.crates-io]\ntauri-plugin-sql = { path = "%s" }\n' "$(cd ../tauri-plugin-sql && pwd)" > ../.cargo/config.toml
mkdir -p src/styles/shared
cp ../../../../ui/{tokens,components}.css src/styles/shared/
if [[ $profile != test || ! -d node_modules ]]; then
  npm ci --ignore-scripts --no-audit --no-fund
fi
npm test -- src/main.test.tsx src/services/email/imapSmtpProvider.test.ts src/components/accounts/SetupClientId.test.tsx src/components/ui/Modal.test.tsx src/services/db/accounts.test.ts src/services/db/connection.test.ts src/services/gmail/auth.test.ts src/services/imap/imapConfigBuilder.test.ts src/QwenMail.test.tsx src/MailConnect.test.tsx src/services/mailImport.test.ts src/services/qwenMail.test.ts src/services/imap/autoDiscovery.test.ts src/services/imap/folderMapper.test.ts src/MailCompose.test.tsx src/suite/mail/mailboxes.test.ts src/suite/mail/listModel.test.ts src/suite/mail/Sidebar.test.tsx src/suite/mail/MessageList.test.tsx src/suite/mail/mailData.test.ts src/suite/mail/layout.test.ts src/suite/mail/Reader.test.tsx src/suite/mail/bodyContent.test.ts src/suite/mail/Attachments.test.tsx src/suite/mail/attachmentData.test.ts
rustc --edition 2021 --test src-tauri/src/handoff.rs -o ../handoff-test
../handoff-test
node ../../../../branding/build-icons.mjs mail contacts calendar
# The patched SQL plugin rewrites Cargo.lock; keep the pinned one.
cp src-tauri/Cargo.lock ../Cargo.lock.keep
trap 'mv -f ../Cargo.lock.keep src-tauri/Cargo.lock' EXIT
export MAIL_PROFILE="$profile"
# Keep the checked-out icons intact even if a later bundle fails.
icon_backup=$(mktemp -d ../suite-icons.XXXXXX)
cp -R src-tauri/icons/. "$icon_backup/"
restore_bundle_inputs() {
  mv -f ../Cargo.lock.keep src-tauri/Cargo.lock
  cp -R "$icon_backup/." src-tauri/icons/
  rm -rf "$icon_backup"
}
trap restore_bundle_inputs EXIT
bundle_metadata() { node ../../launchers.mjs "$profile" "$app" "$1"; }
for app in mail contacts calendar; do
  export SUITE_APP="$app" VITE_SUITE_APP="$app"
  config=$(bundle_metadata config)
  icons=../../../../branding/dist/$app
  cp "$icons/icon-32.png" src-tauri/icons/32x32.png
  cp "$icons/icon-128.png" src-tauri/icons/128x128.png
  cp "$icons/icon-256.png" src-tauri/icons/128x128@2x.png
  cp "$icons/icon-1024.png" src-tauri/icons/icon.png
  if [[ $(uname -s) == Darwin ]]; then
    cp "$icons/icon.icns" src-tauri/icons/icon.icns
    npm run tauri build -- --bundles app --config "$config"
    bundle="src-tauri/target/release/bundle/macos/$(bundle_metadata productName).app"
    output="../$(bundle_metadata output)"
    [[ $(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$bundle/Contents/Info.plist") == "$(bundle_metadata identifier)" ]]
    if [[ $profile == test ]]; then
      codesign --force --sign - "$bundle"
      codesign --verify "$bundle"
    else
      ../../signing.sh sign "$bundle"
    fi
    # Swap bundles by rename so a running copy keeps its own files until it quits.
    rm -rf "$output.new" "$output.old"
    ditto "$bundle" "$output.new"
    [[ ! -e $output ]] || mv "$output" "$output.old"
    mv "$output.new" "$output"
    rm -rf "$output.old"
  else
    npm run tauri build -- --no-bundle --config "$config"
    install -m 755 src-tauri/target/release/velo "../$(bundle_metadata binary)"
  fi
done
node ../../launchers.mjs "$profile"
