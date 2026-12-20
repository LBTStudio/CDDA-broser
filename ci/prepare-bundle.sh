#!/usr/bin/env bash
# CDDA 0.I ブラウザ版: 配布用の build/ を組み立てる
#
# ==================================================================
# このスクリプトの立ち位置
# ==================================================================
#   data ジョブ    : ci/prepare-data.sh   → .data / .data.js
#   link ジョブ    : ci/link.sh           → .js / .wasm
#   bundle ジョブ  : このスクリプト        ← ここで合流させる
#
# 上流 build-scripts/prepare-web.sh の最終段（build/ への
# コピー）に相当する。.js / .wasm と .data / .data.js の
# 両方が揃って初めて実行できるので、独立させてある。
#
# ==================================================================
# 検証を厚くしている理由
# ==================================================================
# ここは【ビルドの最終関門】である。ここを通った成果物が
# そのまま GitHub Pages に載り、利用者のブラウザで動く。
#
# 分割ビルドでは成果物が複数のジョブから集まってくるため、
# 「あるジョブのアーティファクトのダウンロードだけ失敗した」
# という壊れ方がありうる。その場合ファイルが 1 個欠けた
# 状態で公開され、ブラウザ側で初めて
#   ・.data が無い → ゲームデータが無くタイトルすら出ない
#   ・.wasm が無い → 真っ白な画面
# という形で発覚する。利用者が最初に踏むことになる。
#
# したがってここでは【1 個ずつ、サイズまで】検証する。
set -euo pipefail

# Invoked both directly and sourced, so the directory must come from BASH_SOURCE: "$0" is the
# caller's path when sourced, which silently points at the wrong tree.
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"

. "$SCRIPT_DIR/require-cdda-source.sh"
cdda_require_source Makefile data

# shellcheck source=./make-args.sh
. "$SCRIPT_DIR/make-args.sh"
# shellcheck source=./progress.sh
. "$SCRIPT_DIR/progress.sh"

echo "=================================================================="
echo "[BUNDLE] 配布物の組み立てを開始"
echo "=================================================================="

# ------------------------------------------------------------------
# 手順 1: 入力の検証
# ------------------------------------------------------------------
echo "[BUNDLE] === 手順 1/3: 入力ファイルの検証 ==="

# 【期待される入力と、その出どころ】
#   cataclysm-tiles.data     ← data ジョブ
#   cataclysm-tiles.data.js  ← data ジョブ
#   cataclysm-tiles.js       ← link ジョブ
#   cataclysm-tiles.wasm     ← link ジョブ
#   build-data/web/index.html← CDDA のソース（後で差し替える）
#   data/font/Terminus.ttf   ← CDDA のソース
#   data/cataicon.ico        ← CDDA のソース
missing=0
check_input() {
    local path="$1" origin="$2"
    if [ ! -s "$path" ]; then
        echo "ERROR: 入力が欠けています: $path" >&2
        echo "       出どころ: $origin" >&2
        missing=$(( missing + 1 ))
    else
        printf '[BUNDLE]   OK %-28s %8s  (%s)\n' \
            "$path" "$( du -h "$path" | cut -f1 )" "$origin"
    fi
}

check_input "$CDDA_TARGET_DATA"    "data ジョブ / prepare-data.sh"
check_input "$CDDA_TARGET_DATA_JS" "data ジョブ / prepare-data.sh"
# 少なくとも一方のバックエンドペアが必要（dual=両方、単一=そのペアのみ）。
if [ -s "$CDDA_TARGET_JS" ] || [ -s "$CDDA_TARGET_WASM" ]; then
    check_input "$CDDA_TARGET_JS"        "link ジョブ / link.sh"
    check_input "$CDDA_TARGET_WASM"      "link ジョブ / link.sh"
fi
if [ -s "$CDDA_TARGET_JS_JSPI" ] || [ -s "$CDDA_TARGET_WASM_JSPI" ]; then
    check_input "$CDDA_TARGET_JS_JSPI"   "link ジョブ (jspi) / link.sh"
    check_input "$CDDA_TARGET_WASM_JSPI" "link ジョブ (jspi) / link.sh"
fi
if [ ! -s "$CDDA_TARGET_JS" ] && [ ! -s "$CDDA_TARGET_JS_JSPI" ]; then
    check_input "$CDDA_TARGET_JS" "link ジョブ / link.sh"
fi
check_input build-data/web/index.html "CDDA ソース"
check_input data/font/Terminus.ttf   "CDDA ソース"
check_input data/cataicon.ico        "CDDA ソース"

if [ "$missing" -gt 0 ]; then
    echo "ERROR: ${missing} 個の入力が欠けているため中止します。" >&2
    echo "       アーティファクトのダウンロードが失敗した可能性があります。" >&2
    exit 1
fi

# ------------------------------------------------------------------
# 手順 2: build/ の組み立て
# ------------------------------------------------------------------
echo "[BUNDLE] === 手順 2/3: build/ の組み立て ==="

# 【rm -rf する理由】
# 前回の残骸が混ざると、古い .wasm が公開されうる。
# 「古いが存在する」ファイルは検証を通ってしまうので、
# 必ず空から作る。
rm -rf build
mkdir -p build

cp build-data/web/index.html build/
cp "$CDDA_TARGET_DATA"     build/
cp "$CDDA_TARGET_DATA_JS"  build/
if [ -s "$CDDA_TARGET_JS" ] && [ -s "$CDDA_TARGET_WASM" ]; then
    cp "$CDDA_TARGET_JS"        build/
    cp "$CDDA_TARGET_WASM"      build/
fi
if [ -s "$CDDA_TARGET_JS_JSPI" ] && [ -s "$CDDA_TARGET_WASM_JSPI" ]; then
    cp "$CDDA_TARGET_JS_JSPI"   build/
    cp "$CDDA_TARGET_WASM_JSPI" build/
fi
cp data/font/Terminus.ttf   build/
cp data/cataicon.ico        build/favicon.ico
# change #51: ship deferred-mod payloads next to the bundle when the
# data job produced them (mods-lazy/ arrives as web_bundle/ in the
# packed-data artifact; absent in the default package).
if [ -d web_bundle/mods-lazy ]; then
    cp -R web_bundle/mods-lazy build/
    test -s build/mods-lazy/manifest.json
    echo "[BUNDLE] lazy mods staged: $(ls build/mods-lazy/*.zip 2>/dev/null | wc -l) zips"
fi

# ------------------------------------------------------------------
# 手順 3: 成果物の検証
# ------------------------------------------------------------------
echo "[BUNDLE] === 手順 3/3: 成果物の検証 ==="

# 上流ワークフローが test -s していたものと同一の一覧。
# 【ここを削ってはいけない】。1 個でも欠けると
# ブラウザで真っ白な画面になり、原因が分かりにくい。
verify_files="build/index.html build/$CDDA_TARGET_DATA build/$CDDA_TARGET_DATA_JS build/Terminus.ttf build/favicon.ico"
if [ -s "build/$CDDA_TARGET_WASM" ]; then
    verify_files="$verify_files build/$CDDA_TARGET_JS build/$CDDA_TARGET_WASM"
fi
for f in $verify_files
do
    if [ ! -s "$f" ]; then
        echo "ERROR: 成果物が欠けています: $f" >&2
        exit 1
    fi
    printf '[BUNDLE]   OK %-34s %8s\n' "$f" "$( du -h "$f" | cut -f1 )"
done
if [ -s "build/$CDDA_TARGET_JS_JSPI" ]; then
    for f in "build/$CDDA_TARGET_JS_JSPI" "build/$CDDA_TARGET_WASM_JSPI"; do
        if [ ! -s "$f" ]; then
            echo "ERROR: 成果物が欠けています: $f" >&2
            exit 1
        fi
        printf '[BUNDLE]   OK %-34s %8s\n' "$f" "$( du -h "$f" | cut -f1 )"
    done
fi

# 【4GB RAM 機で動くかの目安】
# ブラウザは .data を丸ごと展開して仮想ファイルシステムに
# 載せ、.wasm もコンパイル済みコードとしてメモリに持つ。
# したがってこの 2 つの合計は、そのままメモリ消費の下限になる。
data_mib=$(( $( wc -c < "build/$CDDA_TARGET_DATA" ) / 1048576 ))
if [ -s "build/$CDDA_TARGET_WASM" ]; then
    wasm_mib=$(( $( wc -c < "build/$CDDA_TARGET_WASM" ) / 1048576 ))
else
    wasm_mib=$(( $( wc -c < "build/$CDDA_TARGET_WASM_JSPI" ) / 1048576 ))
fi
total_mib="$(( data_mib + wasm_mib ))"

echo "=================================================================="
echo "[BUNDLE] 完了"
echo "[BUNDLE] 配布物合計: $( du -sh build | cut -f1 )"
echo "[BUNDLE] .data ${data_mib} MiB + .wasm ${wasm_mib} MiB = ${total_mib} MiB"
echo "[BUNDLE] （この合計がブラウザのメモリ消費の下限の目安です）"
echo "=================================================================="

# ヘッダは自分で書く（ジョブ間で共有されないため。F-22-4）
step_summary_table "配布物のまとめ" \
    "| bundle | 7 ファイル | - | 合計 $( du -sh build | cut -f1 ) / メモリ下限目安 ${total_mib} MiB |"
