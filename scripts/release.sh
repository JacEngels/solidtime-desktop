#!/bin/bash
# Builds this fork for macOS (Apple Silicon) and Windows (x64) on a Mac and optionally
# publishes both as one GitHub release, from which installed apps update themselves.
# They only look at the latest release, so it always has to contain both platforms.
#
#   scripts/release.sh 0.1.1             build into dist/
#   scripts/release.sh 0.1.1 --publish   build and publish
#
# The macOS certificate is created on first use in ~/.solidtime-signing. Back that folder up
# and keep it secret: without it, installed Mac apps refuse the next update.
# The Windows installer is not signed.
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION="${1:-}"
PUBLISH="${2:-}"
REPO='JacEngels/solidtime-desktop'
if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || [[ -n "$PUBLISH" && "$PUBLISH" != '--publish' ]]; then
    echo 'Usage: scripts/release.sh <x.y.z> [--publish]' >&2
    exit 1
fi

if [[ -n "$PUBLISH" ]]; then
    git fetch --quiet origin
    [[ -z "$(git status --porcelain)" ]] || { echo 'Commit your changes first' >&2; exit 1; }
    [[ -n "$(git branch -r --contains HEAD)" ]] || { echo 'Push your commits first' >&2; exit 1; }
    if gh release view "v$VERSION" --repo "$REPO" >/dev/null 2>&1; then
        echo "Release v$VERSION already exists" >&2
        exit 1
    fi
fi

SIGNING="$HOME/.solidtime-signing"
KEYCHAIN="$SIGNING/signing.keychain-db"
if [[ ! -e "$SIGNING" ]]; then
    echo "Creating a signing certificate in $SIGNING"
    umask 077
    TMP="$(mktemp -d "$HOME/.solidtime-signing.XXXXXX")"
    trap 'rm -rf "$TMP"' EXIT
    /usr/bin/openssl rand -hex 24 >"$TMP/password"
    cat >"$TMP/cert.cnf" <<'CNF'
[req]
distinguished_name = name
x509_extensions = extensions
prompt = no
[name]
CN = solidtime desktop fork
[extensions]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
CNF
    /usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 7300 -config "$TMP/cert.cnf" \
        -keyout "$TMP/key.pem" -out "$TMP/cert.pem" 2>/dev/null
    /usr/bin/openssl pkcs12 -export -inkey "$TMP/key.pem" -in "$TMP/cert.pem" \
        -out "$TMP/cert.p12" -passout "file:$TMP/password"
    PASSWORD="$(cat "$TMP/password")"
    security create-keychain -p "$PASSWORD" "$TMP/signing.keychain-db"
    security import "$TMP/cert.p12" -k "$TMP/signing.keychain-db" -P "$PASSWORD" \
        -T /usr/bin/codesign >/dev/null
    security set-key-partition-list -S apple-tool:,apple: -s -k "$PASSWORD" \
        "$TMP/signing.keychain-db" >/dev/null 2>&1
    rm "$TMP/key.pem" "$TMP/cert.cnf"
    mv "$TMP" "$SIGNING"
    trap - EXIT
fi

security unlock-keychain -p "$(cat "$SIGNING/password")" "$KEYCHAIN"
export SIGN_HOME="$SIGNING/home"
mkdir -p "$SIGN_HOME/Library/Preferences"
HOME="$SIGN_HOME" security list-keychains -d user -s "$KEYCHAIN"
SIGN_HASH="$(/usr/bin/openssl x509 -in "$SIGNING/cert.pem" -noout -fingerprint -sha1 | sed 's/.*=//; s/://g')"
export SIGN_HASH

OUT='dist/release'
ROOT="$PWD"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/solidtime-release.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
rm -rf "$OUT"
mkdir -p "$OUT"
npm run build

# npm only installs native modules for this Mac, so Windows is packed from a copy that
# has the Windows ones. Copied before the macOS build touches node_modules.
WIN="$WORK/app"
cp -Rc . "$WIN"
rm -rf "$WIN/dist"

build_windows() {
    set -e
    cd "$WIN"
    local lock url integrity actual module
    module='node_modules/@miniben90/x-win-win32-x64-msvc'
    lock="$(node -p "const m = require('./package-lock.json').packages['$module']; m.resolved + ' ' + m.integrity")"
    read -r url integrity <<<"$lock"
    curl -fsS "$url" -o "$WORK/x-win.tgz"
    actual="sha512-$(/usr/bin/openssl dgst -sha512 -binary "$WORK/x-win.tgz" | base64 | tr -d '\n')"
    [[ "$actual" == "$integrity" ]] || { echo 'Wrong checksum for x-win' >&2; exit 1; }
    rm -rf node_modules/@miniben90/x-win-darwin-* node_modules/@rollup/rollup-darwin-*
    mkdir -p "$module"
    tar -xzf "$WORK/x-win.tgz" -C "$module" --strip-components 1
    # This NSIS version runs natively on Apple Silicon
    npx electron-builder --win nsis --x64 --publish never \
        -c.extraMetadata.version="$VERSION" -c.toolsets.nsis=1.2.1
}
(build_windows) >"$OUT/windows.log" 2>&1 &
WINDOWS_PID=$!

MAC_STATUS=0
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac dmg zip --arm64 --publish never \
    -c.directories.output="$OUT/mac" -c.extraMetadata.version="$VERSION" \
    -c.mac.identity=- -c.mac.sign=./scripts/sign-mac.cjs \
    -c.mac.notarize=false -c.mac.hardenedRuntime=false || MAC_STATUS=$?
wait "$WINDOWS_PID" || { tail -40 "$OUT/windows.log" >&2; echo 'The Windows build failed' >&2; exit 1; }
[[ "$MAC_STATUS" == 0 ]] || { echo 'The macOS build failed' >&2; exit 1; }

fail() {
    echo "$1" >&2
    exit 1
}
check_asar() {
    "$ROOT/node_modules/.bin/asar" list "$1" >"$WORK/asar.txt"
    if grep -q '^/dist/' "$WORK/asar.txt"; then fail "$1 contains files from dist/"; fi
    "$ROOT/node_modules/.bin/asar" extract-file "$1" package.json >/dev/null
    [[ "$(node -p "require('$WORK/package.json').version")" == "$VERSION" ]] ||
        fail "$1 has the wrong version"
}

APP="$ROOT/$OUT/mac/mac-arm64/solidtime.app"
codesign --verify --deep --strict "$APP"
LEAF="$(tr '[:upper:]' '[:lower:]' <<<"$SIGN_HASH")"
codesign -d -r- "$APP" 2>&1 | grep -q "certificate leaf = H\"$LEAF\"" ||
    fail 'The app is not signed with the certificate'
UNPACKED="$WIN/dist/win-unpacked"
file "$UNPACKED/solidtime.exe" | grep -q 'x86-64' || fail 'solidtime.exe is not an x64 program'
# Modules of another platform would make the app crash at startup
for MODULE in better-sqlite3/build/Release/better_sqlite3.node \
    @miniben90/x-win-win32-x64-msvc/x-win.win32-x64-msvc.node; do
    file "$UNPACKED/resources/app.asar.unpacked/node_modules/$MODULE" | grep -q 'PE32+.*x86-64' ||
        fail "$MODULE is not a Windows x64 module"
done
(cd "$WORK" && check_asar "$APP/Contents/Resources/app.asar")
(cd "$WORK" && check_asar "$UNPACKED/resources/app.asar")

ASSETS=(
    "$OUT/solidtime-arm64.dmg"
    "$OUT/solidtime-arm64.dmg.blockmap"
    "$OUT/solidtime-$VERSION-arm64-mac.zip"
    "$OUT/solidtime-$VERSION-arm64-mac.zip.blockmap"
    "$OUT/latest-arm64-mac.yml"
    "$OUT/solidtime-setup-x64.exe"
    "$OUT/solidtime-setup-x64.exe.blockmap"
    "$OUT/latest-x64.yml"
)
for ASSET in "${ASSETS[@]}"; do
    NAME="$(basename "$ASSET")"
    if [[ -f "$OUT/mac/$NAME" ]]; then mv "$OUT/mac/$NAME" "$ASSET"; else mv "$WIN/dist/$NAME" "$ASSET"; fi
done
rm -rf "$OUT/mac" "$OUT/windows.log"
echo "Built solidtime $VERSION for macOS and Windows in $OUT"

if [[ -n "$PUBLISH" ]]; then
    gh release create "v$VERSION" --repo "$REPO" --target "$(git rev-parse HEAD)" \
        --title "v$VERSION" --notes "solidtime desktop $VERSION" --latest "${ASSETS[@]}"
fi
