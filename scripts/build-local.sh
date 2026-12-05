#!/usr/bin/env bash
# Bare-metal build (Linux/macOS host, 8+ GB RAM). Produces ./build/ static site.
# Aligns with CI contract where practical: applies patches, tunes Makefile,
# uses ci/make-args.sh, and installs the profile-aware shell/index.html.
set -euo pipefail

CDDA_TAG="${CDDA_TAG:-0.I}"
CDDA_UPSTREAM_REPO="${CDDA_UPSTREAM_REPO:-CleverRaven/Cataclysm-DDA}"
EMSDK_VERSION="${EMSDK_VERSION:-3.1.51}"
WRAPPER_ROOT="$( cd "$( dirname "${BASH_SOURCE[0]}" )/.." && pwd )"
WORKDIR="${WORKDIR:-$PWD/cdda-web-workdir}"
# BASH_SOURCE, not "$0": "$0" is the caller's path when this file is sourced.
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

mkdir -p "$WORKDIR" && cd "$WORKDIR"
[ -d emsdk ] || git clone --depth 1 https://github.com/emscripten-core/emsdk.git
./emsdk/emsdk install "$EMSDK_VERSION"
./emsdk/emsdk activate "$EMSDK_VERSION"
# shellcheck source=/dev/null
source ./emsdk/emsdk_env.sh

[ -d Cataclysm-DDA ] || git clone --depth 1 --branch "$CDDA_TAG" "https://github.com/$CDDA_UPSTREAM_REPO.git"
cd Cataclysm-DDA

# Apply repo patches and tune Makefile (same scripts as CI).
bash "$REPO_ROOT/ci/apply-patches.sh" "$REPO_ROOT/patches"
CDDA_LINK_OPT="${CDDA_LINK_OPT:-O2}" bash "$REPO_ROOT/ci/tune-makefile.sh"

# shellcheck source=/dev/null
. "$REPO_ROOT/ci/make-args.sh"
make -j"$(nproc)" "${CDDA_MAKE_ARGS[@]}" "$CDDA_TARGET_JS"

bash build-scripts/prepare-web.sh
cp "$REPO_ROOT/shell/index.html" "$REPO_ROOT/shell/shell.css" "$REPO_ROOT"/shell/*.js build/
mkdir -p build/vendor
cp "$REPO_ROOT/shell/vendor/jszip-3.10.1.min.js" build/vendor/
cp "$REPO_ROOT/shell/vendor/FileSaver-2.0.0.min.js" build/vendor/
cp "$REPO_ROOT/shell/vendor/THIRD-PARTY-LICENSES.md" build/vendor/
test -s build/index.html
test -s build/vendor/jszip-3.10.1.min.js
test -s build/vendor/FileSaver-2.0.0.min.js
test -s build/vendor/THIRD-PARTY-LICENSES.md

echo "Done. Static site in: $(pwd)/build"
echo "Per-player saves, save export, and MOD ZIP tools use the wrapper's custom shell and same-origin vendor libraries."
