#!/bin/bash
# A local code-signing identity for the suite apps (mail, contacts, calendar).
# Ad-hoc signatures change on every build, so the keychain asks again for the
# database key after each rebuild. With one stable certificate the apps keep
# the same designated requirement and the owner allows access only once.
#
#   signing.sh setup          one time, in the owner's own terminal
#   signing.sh sign <bundle>  used by build.sh; ad-hoc when no identity exists
#   signing.sh status
set -euo pipefail
home="$HOME/Library/Application Support/com.qwen.signing"
keychain="$home/signing.keychain-db"
name='Qwen Local Code Signing'

unlock() { security unlock-keychain -p "$(cat "$home/keychain.pass")" "$keychain"; }

case "${1:-}" in
setup)
  [[ -t 0 && -t 1 ]] || { echo '오너 터미널에서 직접 실행하세요.' >&2; exit 2; }
  if [[ -s $home/identity ]]; then echo '서명 인증서가 이미 준비되어 있습니다.'; exit 0; fi
  umask 077
  mkdir -p "$home"
  chmod 700 "$home"
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  cat > "$work/cert.cfg" <<EOF
[req]
distinguished_name=dn
x509_extensions=ext
prompt=no
[dn]
CN=$name
[ext]
basicConstraints=critical,CA:false
keyUsage=critical,digitalSignature
extendedKeyUsage=critical,codeSigning
EOF
  /usr/bin/openssl req -x509 -newkey rsa:3072 -nodes -days 3650 -config "$work/cert.cfg" \
    -keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null
  transfer=$(/usr/bin/openssl rand -hex 16)
  /usr/bin/openssl pkcs12 -export -inkey "$work/key.pem" -in "$work/cert.pem" \
    -out "$work/identity.p12" -passout "pass:$transfer"
  # The signing key lives in its own keychain, outside the search list, so no
  # app ever asks the owner to unlock it.
  /usr/bin/openssl rand -hex 24 | tr -d '\n' > "$home/keychain.pass"
  rm -f "$keychain"
  security create-keychain -p "$(cat "$home/keychain.pass")" "$keychain"
  security set-keychain-settings "$keychain"
  unlock
  security import "$work/identity.p12" -k "$keychain" -P "$transfer" -T /usr/bin/codesign >/dev/null
  security set-key-partition-list -S apple-tool:,apple: -s -k "$(cat "$home/keychain.pass")" "$keychain" >/dev/null
  echo '코드 서명용으로만 이 인증서를 신뢰합니다. macOS가 암호를 물으면 입력하세요.'
  security add-trusted-cert -p codeSign -k "$keychain" "$work/cert.pem"
  /usr/bin/openssl x509 -in "$work/cert.pem" -noout -fingerprint -sha1 |
    sed 's/.*=//; s/://g' | tr -d '\n' > "$home/identity"
  echo "준비했습니다: $name ($(cat "$home/identity"))"
  ;;
sign)
  bundle=${2:?번들 경로가 필요합니다.}
  if [[ -s $home/identity ]]; then
    unlock
    # codesign finds identities only on the search list. Add the signing
    # keychain for this one call and put the owner's list back right after.
    saved=()
    while IFS= read -r line; do
      line=${line#"${line%%[![:space:]]*}"}; line=${line#\"}; line=${line%\"}
      [[ -n $line ]] && saved+=("$line")
    done < <(security list-keychains -d user)
    restore() { security list-keychains -d user -s "${saved[@]}"; }
    trap restore EXIT
    security list-keychains -d user -s "${saved[@]}" "$keychain"
    codesign --force --keychain "$keychain" --sign "$(cat "$home/identity")" "$bundle"
    restore
    trap - EXIT
  else
    codesign --force --sign - "$bundle"
  fi
  codesign --verify --strict "$bundle"
  ;;
status)
  if [[ -s $home/identity ]]; then echo "고정 서명: $name ($(cat "$home/identity"))"
  else echo '고정 서명 없음 (임시 서명으로 빌드합니다)'; fi
  ;;
*) echo '사용법: signing.sh setup | sign <번들> | status' >&2; exit 2 ;;
esac
