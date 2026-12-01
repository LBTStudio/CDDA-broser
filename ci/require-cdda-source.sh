#!/usr/bin/env bash
# Assert that the current directory is a CDDA source tree.
#
# Usage (from a ci/ script):
#   . "$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )/require-cdda-source.sh"
#   cdda_require_source Makefile src
#
# Why a shared helper: seven scripts opened with the same hand-copied block, and
# it had already drifted into three variants (Makefile / Makefile+data /
# Makefile+src). One copy means one message and one place to change.
#
# Sourced, never executed — so it must not touch the caller's shell options.

cdda_require_source() {
    local missing=()
    local p
    for p in "$@"; do
        if [ -f "$p" ] || [ -d "$p" ]; then
            continue
        fi
        missing+=("$p")
    done
    if [ "${#missing[@]}" -gt 0 ]; then
        echo "ERROR: CDDA のソースツリー内で実行してください" >&2
        echo "       見つかりません: ${missing[*]}" >&2
        exit 1
    fi
}
