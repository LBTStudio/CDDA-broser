#!/usr/bin/env bash
# Stage the assembled build directory as a GitHub Pages site and validate required files.
set -euo pipefail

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

cp "$SHELL_INDEX" "$BUILD_DIR/index.html"
grep -q "showLoadProgress" "$BUILD_DIR/index.html"
grep -q "compositionstart" "$BUILD_DIR/index.html"
grep -q "compositionupdate" "$BUILD_DIR/index.html"
echo "独自 index.html への差し替えを確認しました"

rm -rf "$SITE_DIR"
mkdir -p "$SITE_DIR"
cp -a "$BUILD_DIR/." "$SITE_DIR/"

for f in index.html cataclysm-tiles.js cataclysm-tiles.wasm cataclysm-tiles.data cataclysm-tiles.data.js Terminus.ttf favicon.ico; do
  test -s "$SITE_DIR/$f"
done

echo "公開物一覧:"
ls -lh "$SITE_DIR/"
