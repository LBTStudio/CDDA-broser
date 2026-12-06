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
for asset in shell.css shell.js asset-cache.js ime-bridge.js mod-installer.js error-reporting.js boot.js profile.js persistence.js; do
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
if [ ! -s "$BUILD_DIR/shell.js" ]; then
  echo "ERROR: shell.js missing from the staged bundle: $BUILD_DIR/shell.js" >&2
  exit 1
fi
if [ ! -s "$BUILD_DIR/asset-cache.js" ]; then
  echo "ERROR: asset-cache.js missing from the staged bundle: $BUILD_DIR/asset-cache.js" >&2
  exit 1
fi
if [ ! -s "$BUILD_DIR/ime-bridge.js" ]; then
  echo "ERROR: ime-bridge.js missing from the staged bundle: $BUILD_DIR/ime-bridge.js" >&2
  exit 1
fi
if [ ! -s "$BUILD_DIR/mod-installer.js" ]; then
  echo "ERROR: mod-installer.js missing from the staged bundle: $BUILD_DIR/mod-installer.js" >&2
  exit 1
fi
if [ ! -s "$BUILD_DIR/error-reporting.js" ]; then
  echo "ERROR: error-reporting.js missing from the staged bundle: $BUILD_DIR/error-reporting.js" >&2
  exit 1
fi
if [ ! -s "$BUILD_DIR/boot.js" ]; then
  echo "ERROR: boot.js missing from the staged bundle: $BUILD_DIR/boot.js" >&2
  exit 1
fi
if [ ! -s "$BUILD_DIR/profile.js" ]; then
  echo "ERROR: profile.js missing from the staged bundle: $BUILD_DIR/profile.js" >&2
  exit 1
fi
if [ ! -s "$BUILD_DIR/persistence.js" ]; then
  echo "ERROR: persistence.js missing from the staged bundle: $BUILD_DIR/persistence.js" >&2
  exit 1
fi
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

for f in index.html "$CDDA_TARGET_JS" "$CDDA_TARGET_WASM" "$CDDA_TARGET_DATA" "$CDDA_TARGET_DATA_JS" Terminus.ttf favicon.ico; do
  test -s "$SITE_DIR/$f"
done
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
