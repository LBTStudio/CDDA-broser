#!/usr/bin/env bash
# 外部依存なしで走るテストをまとめて実行する。
#
# bench/run-all.sh は emcc + Chromium が要る「実測ベンチ」用。こちらは
# それより軽い「静的・VM 検証」用で、CDDA ソースも emsdk も持たない環境で
# 変更の回帰を素早く確認するために使う。
#
# 使い方:
#   ./run-tests.sh              # CDDA ソースが要るものは SKIP 表示
#   CDDA_SRC=/path/to/cdda ./run-tests.sh
#
# 終了コード: FAIL が 1 つでもあれば 1。SKIP は失敗ではない。
#
# 「走らなかった」と「通った」を混同しないこと。SKIP は理由付きで必ず表示する。

set -u

# BASH_SOURCE, not "$0": "$0" is the caller's path when this file is sourced.
cd "$( dirname "${BASH_SOURCE[0]}" )" || exit 1

CDDA_SRC="${CDDA_SRC:-}"
pass=0
fail=0
skip=0

run_case() {
    local name="$1"; shift
    local out
    out="$( "$@" 2>&1 )"
    if [ $? -eq 0 ]; then
        printf 'PASS  %s\n' "$name"
        pass=$(( pass + 1 ))
    else
        printf 'FAIL  %s\n' "$name"
        printf '%s\n' "$out" | tail -n 20 | sed 's/^/      /'
        fail=$(( fail + 1 ))
    fi
}

skip_case() {
    printf 'SKIP  %s  (%s)\n' "$1" "$2"
    skip=$(( skip + 1 ))
}

echo "=================================================================="
echo "[TEST] 静的・VM 検証"
echo "=================================================================="

# ---- CDDA ソース不要 ------------------------------------------------
run_case "asset_loader_test.js" node asset_loader_test.js
run_case "ime_bridge_test.js" node ime_bridge_test.js
run_case "verify-negative-tests.mjs" node ../scripts/verify-negative-tests.mjs

# ---- パッチ適用済み CDDA ソースが必要 --------------------------------
if [ -n "$CDDA_SRC" ]; then
    run_case "idbfs_sync_test.js" node idbfs_sync_test.js "$CDDA_SRC"
    run_case "input_utf8_test.py" python3 input_utf8_test.py "$CDDA_SRC"
    run_case "key_repeat_test.py" python3 key_repeat_test.py "$CDDA_SRC"
    run_case "runtime_efficiency_test.py" python3 runtime_efficiency_test.py "$CDDA_SRC"
    run_case "jspi_build_test.py" python3 jspi_build_test.py "$CDDA_SRC"
else
    skip_case "idbfs_sync_test.js" "CDDA_SRC 未設定"
    skip_case "input_utf8_test.py" "CDDA_SRC 未設定"
    skip_case "key_repeat_test.py" "CDDA_SRC 未設定"
    skip_case "runtime_efficiency_test.py" "CDDA_SRC 未設定"
    skip_case "jspi_build_test.py" "CDDA_SRC 未設定"
fi

# ---- emcc + Chromium + パッチ済みCDDA が必要（手動ティア。run-all.sh には含まれない） ----
skip_case "idbfs_browser_test.js" "要 CDDA_EMCC + パッチ済みCDDA + playwright-core（手動実行、README参照）"
skip_case "key_repeat_browser_test.js" "要 CDDA_EMXX + パッチ済みCDDA + key_repeat_test.py 先行実行（手動、README参照）"
skip_case "scheduler_browser_test.js" "要 CDDA_EMXX + パッチ済みCDDA + playwright-core（手動実行、README参照）"

echo
echo "------------------------------------------------------------------"
printf 'PASS %d / FAIL %d / SKIP %d\n' "$pass" "$fail" "$skip"
echo "------------------------------------------------------------------"

[ "$fail" -eq 0 ] || exit 1
