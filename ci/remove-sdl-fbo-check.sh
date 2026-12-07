#!/usr/bin/env bash
# Drop SDL GL renderer's per-bind glCheckFramebufferStatusEXT validation
# from the Emscripten-built SDL2 port source.
#
# Why: SDL's GL/GLES2 renderers call glCheckFramebufferStatus on every
# SetRenderTarget bind (Emscripten selects the opengles2 driver). CDDA rebinds its single
# display-buffer FBO at least once per refresh_display(), and in the
# browser ANGLE's completeness validation costs ~2 samples (8ms+) per
# turn in CDP profiles (~14% of busy samples during turn progression).
# The FBO is created by SDL itself from a plain ARGB8888 texture with
# fixed size, so completeness is deterministic; validating it on every
# bind buys nothing. This replaces the driver call with the
# GL_FRAMEBUFFER_COMPLETE_EXT constant (status variable stays used,
# no -Werror unused-variable risk) and forces the port to rebuild.
# Fails loudly if the expected call site is not found verbatim, so an
# Emscripten/SDL upgrade cannot silently skip the patch.
set -euo pipefail

# shellcheck source=/dev/null
source "$EMSDK/emsdk_env.sh"

CACHE_DIR="${EMCC_CACHE:-$EMSDK/upstream/emscripten/cache}"

find_sdl_gl() {
    find "$CACHE_DIR" \( -name 'SDL_render_gl.c' -o -name 'SDL_render_gles2.c' \) -print 2>/dev/null | head -20
}

mapfile -t gl_files < <(find_sdl_gl)
if [ "${#gl_files[@]}" -eq 0 ]; then
    printf 'int main(void) { return 0; }\n' > /tmp/cdda-sdl-probe.c
    emcc /tmp/cdda-sdl-probe.c -sUSE_SDL=2 -o /tmp/cdda-sdl-probe.js
    mapfile -t gl_files < <(find_sdl_gl)
fi
if [ "${#gl_files[@]}" -eq 0 ]; then
    echo "ERROR: SDL_render_gl.c not found under $CACHE_DIR after port build" >&2
    exit 1
fi

# shellcheck disable=SC2086
python3 - "${gl_files[@]}" <<'PY'
import pathlib
import re
import sys

# Emscripten selects SDL's opengles2 renderer (WebGL2), not the desktop
# opengl one; both drivers validate FBO completeness on every
# SetRenderTarget bind. Patch both call sites.
patterns = [
    (r"data->glCheckFramebufferStatusEXT\(GL_FRAMEBUFFER_EXT\)",
     "GL_FRAMEBUFFER_COMPLETE_EXT"),
    (r"data->glCheckFramebufferStatus\(GL_FRAMEBUFFER\)",
     "GL_FRAMEBUFFER_COMPLETE"),
]
for raw in sys.argv[1:]:
    path = pathlib.Path(raw)
    text = path.read_text(encoding="utf-8", errors="surrogateescape")
    total = 0
    for pattern, replacement in patterns:
        text, count = re.subn(pattern, replacement, text)
        total += count
    if total == 0:
        print(f"ERROR: no framebuffer-status call site in {path}", file=sys.stderr)
        sys.exit(1)
    path.write_text(text, encoding="utf-8", errors="surrogateescape")
    print(f"[SDL-FBO] removed {total} framebuffer-status check(s) in {path}")
PY

# Force the port to rebuild from the patched source on next emcc use.
find "$CACHE_DIR/ports-builds" -maxdepth 1 -iname '*sdl*' -exec rm -rf {} + 2>/dev/null || true
find "$CACHE_DIR/sysroot" -name 'libSDL2*' -delete 2>/dev/null || true
echo "[SDL-FBO] SDL port framebuffer-status checks removed; port will rebuild patched"
