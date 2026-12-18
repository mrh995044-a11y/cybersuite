#!/usr/bin/env bash
# Build and verify CyberSuit.zxp with Adobe's ZXPSignCmd.
# This script never substitutes ZIP/OpenSSL signing for Adobe ZXP signing.
set -euo pipefail
set -f

ROOT=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
DIST=${CYBER_SUIT_DIST_DIR:-"$ROOT/dist"}
mkdir -p "$DIST"
DIST=$(CDPATH= cd -- "$DIST" && pwd)
WORK="$DIST/.cybersuit-build"
STAGE="$WORK/package"
CANDIDATE="$WORK/CyberSuit.zxp"
OUTPUT="$DIST/CyberSuit.zxp"
CERT_DIR=${CYBER_SUIT_CERT_DIR:-"$ROOT/.certs"}
CERT_FILE=${CYBER_SUIT_CERT_FILE:-"$CERT_DIR/CyberSuit.p12"}
PASS_FILE=${CYBER_SUIT_PASS_FILE:-"$CERT_DIR/CyberSuit.pass"}
CERT_PASSWORD=${CYBER_SUIT_CERT_PASSWORD:-}
SIGNER=""
ERROR=""

cleanup() {
  if [[ -n "${WORK:-}" && "$WORK" == "$DIST/.cybersuit-build" ]]; then
    rm -rf "$WORK"
  fi
}
trap cleanup EXIT
fail() {
  ERROR=$1
  printf 'CyberSuit build failed: %s\n' "$ERROR" >&2
  exit 1
}

find_signer() {
  local candidate
  if [[ -n "${ZXPSIGNCMD:-}" ]]; then
    [[ -f "$ZXPSIGNCMD" && -x "$ZXPSIGNCMD" ]] || fail "ZXPSIGNCMD must point to an executable Adobe ZXPSignCmd binary: $ZXPSIGNCMD"
    SIGNER=$ZXPSIGNCMD
    return
  fi
  for candidate in ZXPSignCmd ZXPSignCmd-64bit ZXPSignCmd.exe ZXPSignCmd-64bit.exe; do
    if command -v "$candidate" >/dev/null 2>&1; then
      SIGNER=$(command -v "$candidate")
      return
    fi
  done
  for candidate in \
    "$ROOT/tools/ZXPSignCmd" "$ROOT/tools/ZXPSignCmd-64bit" "$ROOT/tools/ZXPSignCmd.exe" \
    "$HOME/Downloads/ZXPSignCmd" "$HOME/Downloads/ZXPSignCmd-64bit" \
    "/Applications/ZXPSignCmd" "/Applications/ZXPSignCmd-64bit" \
    "/Applications/ZXPSignCmd.app/Contents/MacOS/ZXPSignCmd" \
    "/Applications/Adobe CEP/ZXPSignCmd" "/Applications/Utilities/Adobe CEP/ZXPSignCmd" \
    "/usr/local/bin/ZXPSignCmd" "/opt/Adobe/CEP/ZXPSignCmd" "/opt/adobe/CEP/ZXPSignCmd"; do
    if [[ -f "$candidate" && -x "$candidate" ]]; then
      SIGNER=$candidate
      return
    fi
  done
  fail "Adobe ZXPSignCmd was not found. Install it from Adobe-CEP/CEP-Resources (current 4.1.3 toolkit), then set ZXPSIGNCMD to its full executable path. No unsigned ZIP was renamed."
}

rm -rf "$WORK"
rm -f "$OUTPUT" "$CANDIDATE"
find_signer
mkdir -p "$CERT_DIR"
if [[ -n "$CERT_PASSWORD" ]]; then
  :
elif [[ -f "$PASS_FILE" ]]; then
  IFS= read -r CERT_PASSWORD < "$PASS_FILE" || fail "Could not read the certificate password file: $PASS_FILE"
fi
[[ -n "$CERT_PASSWORD" ]] || CERT_PASSWORD=""

if [[ -e "$CERT_FILE" && ! -s "$CERT_FILE" ]]; then
  fail "The certificate file is empty: $CERT_FILE"
fi
if [[ ! -f "$CERT_FILE" ]]; then
  if [[ -z "$CERT_PASSWORD" ]]; then
    if command -v openssl >/dev/null 2>&1; then
      CERT_PASSWORD=$(openssl rand -hex 32)
    elif command -v python3 >/dev/null 2>&1; then
      CERT_PASSWORD=$(python3 -c 'import secrets; print(secrets.token_hex(32))')
    else
      CERT_PASSWORD=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
    fi
    [[ ${#CERT_PASSWORD} -ge 64 ]] || fail "Could not generate a strong certificate password. Set CYBER_SUIT_CERT_PASSWORD and retry."
    (umask 077; printf '%s\n' "$CERT_PASSWORD" > "$PASS_FILE")
    chmod 600 "$PASS_FILE"
  fi
  printf 'Creating a self-signed CyberSuit certificate (local development identity).\n'
  "$SIGNER" -selfSignedCert \
    "${CYBER_SUIT_CERT_COUNTRY:-US}" \
    "${CYBER_SUIT_CERT_STATE:-California}" \
    "${CYBER_SUIT_CERT_ORG:-CyberSuit}" \
    "${CYBER_SUIT_CERT_CN:-CyberSuit Local Development}" \
    "$CERT_PASSWORD" "$CERT_FILE" \
    -validityDays "${CYBER_SUIT_CERT_VALIDITY_DAYS:-3650}" || fail "ZXPSignCmd could not create the self-signed certificate. Check the certificate fields, password, and output path."
  [[ -s "$CERT_FILE" ]] || fail "ZXPSignCmd reported success but did not create $CERT_FILE"
  chmod 600 "$CERT_FILE" "$PASS_FILE" 2>/dev/null || chmod 600 "$CERT_FILE"
else
  [[ -n "$CERT_PASSWORD" ]] || fail "The certificate exists but no password was supplied. Set CYBER_SUIT_CERT_PASSWORD or provide the protected pass file: $PASS_FILE"
  printf 'Reusing certificate: %s\n' "$CERT_FILE"
fi

mkdir -p "$STAGE/CSXS" "$STAGE/css" "$STAGE/js" "$STAGE/jsx"
RUNTIME_FILES=(
  "CSXS/manifest.xml"
  "index.html"
  "css/style.css"
  "js/CSInterface.js"
  "js/ai.js"
  "js/ffmpeg.js"
  "js/ease.js"
  "js/main.js"
  "jsx/hostscript.jsx"
  "README.md"
)
for relative in "${RUNTIME_FILES[@]}"; do
  [[ -f "$ROOT/$relative" && ! -L "$ROOT/$relative" ]] || fail "Required runtime file is missing or is a symlink: $relative"
  cp "$ROOT/$relative" "$STAGE/$relative"
done

# The explicit allowlist excludes .debug, tests, build scripts, certificates,
# dist, VCS data, temporary files, and every unreviewed additional asset.
STAGED_COUNT=$(find "$STAGE" -type f | wc -l | tr -d ' ')
[[ "$STAGED_COUNT" == "${#RUNTIME_FILES[@]}" ]] || fail "The staging allowlist count changed unexpectedly."

if [[ -n "${CYBER_SUIT_TSA_SERVERS:-}" ]]; then
  TSA_LIST=$CYBER_SUIT_TSA_SERVERS
else
  TSA_LIST="http://timestamp.digicert.com http://timestamp.comodoca.com/rfc3161 http://time.certum.pl/"
fi
SIGNED=0
for TSA in $TSA_LIST; do
  rm -f "$CANDIDATE"
  printf 'Signing with timestamp server: %s\n' "$TSA"
  if "$SIGNER" -sign "$STAGE" "$CANDIDATE" "$CERT_FILE" "$CERT_PASSWORD" -tsa "$TSA" && [[ -s "$CANDIDATE" ]]; then
    SIGNED=1
    break
  fi
  printf 'Timestamped signing failed; trying the next server.\n' >&2
done
if [[ "$SIGNED" != "1" ]]; then
  if [[ "${CYBER_SUIT_ALLOW_UNTIMESTAMPED:-0}" == "1" ]]; then
    printf 'WARNING: signing without a trusted timestamp; certificate expiry can invalidate this ZXP.\n' >&2
    "$SIGNER" -sign "$STAGE" "$CANDIDATE" "$CERT_FILE" "$CERT_PASSWORD" || fail "Untimestamped signing also failed."
    [[ -s "$CANDIDATE" ]] || fail "The signer did not create a package."
  else
    fail "All timestamp servers failed. Check network/TSA availability or set CYBER_SUIT_TSA_SERVERS. Untimestamped signing requires explicit CYBER_SUIT_ALLOW_UNTIMESTAMPED=1."
  fi
fi

mv "$CANDIDATE" "$OUTPUT"
if ! "$SIGNER" -verify "$OUTPUT" -certinfo -skipOnlineRevocationChecks; then
  rm -f "$OUTPUT"
  fail "ZXPSignCmd verification failed. The unverified package was deleted."
fi
[[ -s "$OUTPUT" ]] || fail "Verification returned without a readable output package."
printf 'SUCCESS: Adobe-signed and ZXPSignCmd-verified package: %s\n' "$OUTPUT"
printf 'Self-signed certificates are not automatically OS-trusted; installers may show a trust warning.\n'
