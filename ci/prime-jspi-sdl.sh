#!/usr/bin/env bash
# Prime JSPI SDL dependency variants. Used only by experimental JSPI workflow path.
set -euo pipefail
source "$EMSDK/emsdk_env.sh"
embuilder build freetype harfbuzz sdl2_ttf sdl2_image
