#!/usr/bin/env bash
# Prime SDL dependency variants (embuilder pre-build). Runs for every backend: without it the compile shards' parallel make races on the emcc sysroot cache (libSDL2.a lock AssertionError) whenever the emsdk cache is cold.
set -euo pipefail
source "$EMSDK/emsdk_env.sh"
embuilder build zlib libpng freetype harfbuzz sdl2 sdl2_ttf sdl2_image
# change #64: memory64 experiments need the wasm64 sysroot variants primed
# too, or every shard races building sysroot/lib/wasm64-emscripten/*
# (measured lock AssertionError in runs 51985546274/51986744937).
if [ -n "${CDDA_MEMORY64:-}" ]; then
  embuilder build --wasm64 zlib libpng freetype harfbuzz sdl2 sdl2_ttf sdl2_image
fi
