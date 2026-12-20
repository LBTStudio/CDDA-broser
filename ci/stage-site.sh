#!/usr/bin/env bash
# Stage the assembled build directory as a GitHub Pages site and validate required files.
set -euo pipefail

# Asset names are declared in ci/make-args.sh. Resolve this script's own
# directory with BASH_SOURCE, not "$0": "$0" is the caller's path when sourced.
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
# shellcheck source=./make-args.sh
. "$SCRIPT_DIR/make-args.sh"

BUILD_DIR="${1:-build}"
SITE_DIR="${2:-site}"
SHELL_INDEX="${3:-../shell/index.html}"

if [ ! -d "$BUILD_DIR" ]; then
  echo "ERROR: build directory not found: $BUILD_DIR" >&2
  exit 1
fi
if [ ! -f "$SHELL_INDEX" ]; then
  echo "ERROR: shell index not found: $SHELL_INDEX" >&2
  exit 1
fi

SHELL_DIR="$(cd "$(dirname "$SHELL_INDEX")" && pwd)"
cp "$SHELL_INDEX" "$BUILD_DIR/index.html"
# Single declaration of the shell asset set: the copy loop below and the
# required-script check further down both consume it.
SHELL_ASSETS="shell.css shell.js asset-cache.js ime-bridge.js mod-installer.js error-reporting.js boot.js profile.js persistence.js coi-serviceworker.min.js"
for asset in $SHELL_ASSETS; do
  cp "$SHELL_DIR/$asset" "$BUILD_DIR/$asset"
done
mkdir -p "$BUILD_DIR/vendor"
cp -R "$SHELL_DIR/vendor/." "$BUILD_DIR/vendor/"
test -s "$BUILD_DIR/vendor/jszip-3.10.1.min.js"
test -s "$BUILD_DIR/vendor/FileSaver-2.0.0.min.js"
test -s "$BUILD_DIR/vendor/THIRD-PARTY-LICENSES.md"
# The shell scripts are tracked and always copied, so require them outright. The old
# fallback that grepped index.html is unreachable (the scripts are tracked and always
# copied) and would fail if reached, because index.html holds no shell code.
for asset in $SHELL_ASSETS; do
  case "$asset" in
    *.js)
      if [ ! -s "$BUILD_DIR/$asset" ]; then
        echo "ERROR: $asset missing from the staged bundle: $BUILD_DIR/$asset" >&2
        exit 1
      fi
      ;;
  esac
done
# Guard: required shell hooks remain present in staged bundle. The vendor
# paths are grepped here (not in the workflow) so this script is the single
# staging SSOT; the workflow bundle job only calls it.
grep -q "vendor/jszip-3.10.1.min.js" "$BUILD_DIR/asset-cache.js"
grep -q "vendor/FileSaver-2.0.0.min.js" "$BUILD_DIR/asset-cache.js"
grep -q "showLoadProgress" "$BUILD_DIR/asset-cache.js"
grep -q "compositionstart" "$BUILD_DIR/ime-bridge.js"
grep -q "compositionupdate" "$BUILD_DIR/ime-bridge.js"
echo "独自 index.html への差し替えを確認しました"

rm -rf "$SITE_DIR"
mkdir -p "$SITE_DIR"
cp -a "$BUILD_DIR/." "$SITE_DIR/"
# change #51: ship deferred-mod payloads next to the bundle when the
# data job produced them (absent in the default package).
if [ -d "$SITE_DIR/mods-lazy" ]; then
  test -s "$SITE_DIR/mods-lazy/manifest.json"
  echo "lazy mods staged: $(ls "$SITE_DIR/mods-lazy"/*.zip 2>/dev/null | wc -l) zips"
fi

# Pre-compress the two large binaries: the shell fetches the .br sibling
# first (change #50: measured data 31.5MB vs 36.8MB gzip, wasm 6.3MB vs
# 11.6MB gzip at q11) and falls back to .gz, then the raw file. The raw
# files stay staged as the fallback for older browsers and the stock
# Emscripten loader. Brotli is generated when the CLI is available;
# its absence only costs transfer size, never correctness.
for f in "$CDDA_TARGET_WASM" "$CDDA_TARGET_DATA"; do
  if [ -s "$SITE_DIR/$f" ]; then
    gzip -6 -n -c "$SITE_DIR/$f" > "$SITE_DIR/$f.gz"
    test -s "$SITE_DIR/$f.gz"
    if command -v brotli >/dev/null 2>&1; then
      brotli -q 11 -c "$SITE_DIR/$f" > "$SITE_DIR/$f.br"
      test -s "$SITE_DIR/$f.br"
    fi
  fi
done
if [ -s "$SITE_DIR/$CDDA_TARGET_WASM_JSPI" ]; then
  gzip -6 -n -c "$SITE_DIR/$CDDA_TARGET_WASM_JSPI" > "$SITE_DIR/$CDDA_TARGET_WASM_JSPI.gz"
  test -s "$SITE_DIR/$CDDA_TARGET_WASM_JSPI.gz"
  if command -v brotli >/dev/null 2>&1; then
    brotli -q 11 -c "$SITE_DIR/$CDDA_TARGET_WASM_JSPI" > "$SITE_DIR/$CDDA_TARGET_WASM_JSPI.br"
    test -s "$SITE_DIR/$CDDA_TARGET_WASM_JSPI.br"
  fi
fi

for f in index.html "$CDDA_TARGET_JS" "$CDDA_TARGET_WASM" "$CDDA_TARGET_DATA" "$CDDA_TARGET_DATA_JS" Terminus.ttf favicon.ico; do
  if [ -s "$SITE_DIR/$f" ]; then
    test -s "$SITE_DIR/$f"
  elif [ "$f" = "$CDDA_TARGET_JS" ] || [ "$f" = "$CDDA_TARGET_WASM" ]; then
    if [ ! -s "$SITE_DIR/$CDDA_TARGET_WASM_JSPI" ]; then
      echo "ERROR: $f missing from the staged site (and no JSPI pair either)" >&2
      exit 1
    fi
  else
    test -s "$SITE_DIR/$f"
  fi
done
if [ -s "$SITE_DIR/$CDDA_TARGET_WASM_JSPI" ]; then
  test -s "$SITE_DIR/$CDDA_TARGET_JS_JSPI"
fi
# shell.css/shell.js are optional during transition but must be present when index references them.
if grep -q 'src="shell.js"' "$SITE_DIR/index.html"; then test -s "$SITE_DIR/shell.js"; fi
if grep -q 'href="shell.css"' "$SITE_DIR/index.html"; then test -s "$SITE_DIR/shell.css"; fi

# A page whose <style>/<script> tags do not balance parses its whole body as text: the site is
# blank, yet every file-existence check above still passes. Fail here, before deploy, instead of
# discovering it from a user-facing white screen.
for tag in style script; do
  open="$( { grep -oE "<${tag}([ >]|$)" "$SITE_DIR/index.html" || true; } | wc -l | tr -d ' ')"
  close="$( { grep -oE "</${tag}>" "$SITE_DIR/index.html" || true; } | wc -l | tr -d ' ')"
  if [ "$open" != "$close" ]; then
    echo "ERROR: staged index.html has unbalanced <${tag}> tags: ${open} open vs ${close} close" >&2
    exit 1
  fi
done

echo "公開物一覧:"
ls -lh "$SITE_DIR/"
