#!/usr/bin/env bash
# Prime SDL dependency variants (embuilder pre-build). Runs for every backend: without it the compile shards' parallel make races on the emcc sysroot cache (libSDL2.a lock AssertionError) whenever the emsdk cache is cold.
set -euo pipefail
source "$EMSDK/emsdk_env.sh"
embuilder build zlib libpng freetype harfbuzz sdl2 sdl2_ttf sdl2_image
