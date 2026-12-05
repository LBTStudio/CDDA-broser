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
run_case "activity_pacing_wakeup_test.js" node activity_pacing_wakeup_test.js
run_case "config_migration_test.js" node config_migration_test.js
run_case "browser_health_test.mjs" node browser_health_test.mjs
run_case "mod_zip_test.js" node mod_zip_test.js
run_case "offline_dependency_test.js" node offline_dependency_test.js
run_case "profile_storage_test.js" node profile_storage_test.js
run_case "save_export_test.js" node save_export_test.js
run_case "storage_persistence_warning_test.js" node storage_persistence_warning_test.js
run_case "link_cache_fingerprint_test.py" python3 link_cache_fingerprint_test.py
run_case "workflow_safety_test.py" python3 workflow_safety_test.py
run_case "verify-negative-tests.mjs" node ../scripts/verify-negative-tests.mjs

# ---- パッチ適用済み CDDA ソースが必要 --------------------------------
if [ -n "$CDDA_SRC" ]; then
    run_case "idbfs_sync_test.js" node idbfs_sync_test.js "$CDDA_SRC"
    run_case "input_utf8_test.py" python3 input_utf8_test.py "$CDDA_SRC"
    run_case "key_repeat_test.py" python3 key_repeat_test.py "$CDDA_SRC"
    run_case "runtime_efficiency_test.py" python3 runtime_efficiency_test.py "$CDDA_SRC"
    run_case "jspi_build_test.py" python3 jspi_build_test.py "$CDDA_SRC"
    run_case "sleep_save_test.py" python3 sleep_save_test.py "$CDDA_SRC"
    run_case "gear_guide_test.py" python3 gear_guide_test.py "$CDDA_SRC"
    run_case "treatment_highlight_test.py" python3 treatment_highlight_test.py "$CDDA_SRC"
    run_case "martial_arts_keybinding_test.py" python3 martial_arts_keybinding_test.py "$CDDA_SRC"
    run_case "fire_neighbor_buffer_test.py" python3 fire_neighbor_buffer_test.py "$CDDA_SRC"
    run_case "gas_spread_buffer_test.py" python3 gas_spread_buffer_test.py "$CDDA_SRC"
    run_case "item_snapshot_test.py" python3 item_snapshot_test.py "$CDDA_SRC"
    run_case "large_entity_churn_test.py" python3 large_entity_churn_test.py "$CDDA_SRC"
    run_case "mapbuffer_fixed_array_test.py" python3 mapbuffer_fixed_array_test.py "$CDDA_SRC"
    run_case "monster_death_sweep_test.py" python3 monster_death_sweep_test.py "$CDDA_SRC"
    run_case "monster_remove_dead_test.py" python3 monster_remove_dead_test.py "$CDDA_SRC"
    run_case "monster_scan_test.py" python3 monster_scan_test.py "$CDDA_SRC"
    run_case "monster_snapshot_test.py" python3 monster_snapshot_test.py "$CDDA_SRC"
    run_case "mon_info_hotloop_test.py" python3 mon_info_hotloop_test.py "$CDDA_SRC"
    run_case "nearby_items_hash_test.py" python3 nearby_items_hash_test.py "$CDDA_SRC"
    run_case "target_view_controls_test.py" python3 target_view_controls_test.py "$CDDA_SRC"
    run_case "vehicle_collision_buffer_test.py" python3 vehicle_collision_buffer_test.py "$CDDA_SRC"
    run_case "vehicle_move_render_batch_test.py" python3 vehicle_move_render_batch_test.py "$CDDA_SRC"
    run_case "vehicle_turn_worklist_test.py" python3 vehicle_turn_worklist_test.py "$CDDA_SRC"
    run_case "vehicle_zone_cache_test.py" python3 vehicle_zone_cache_test.py "$CDDA_SRC"
    run_case "visible_creature_position_test.py" python3 visible_creature_position_test.py "$CDDA_SRC"
    run_case "wind_blocker_neighbor_reuse_test.py" python3 wind_blocker_neighbor_reuse_test.py "$CDDA_SRC"
    run_case "ime_commit_chunk_test.js" node ime_commit_chunk_test.js "$CDDA_SRC"
    run_case "sleep_save_test.py" python3 sleep_save_test.py "$CDDA_SRC"
    run_case "gear_guide_test.py" python3 gear_guide_test.py "$CDDA_SRC"
    run_case "treatment_highlight_test.py" python3 treatment_highlight_test.py "$CDDA_SRC"
    run_case "martial_arts_keybinding_test.py" python3 martial_arts_keybinding_test.py "$CDDA_SRC"
    run_case "fire_neighbor_buffer_test.py" python3 fire_neighbor_buffer_test.py "$CDDA_SRC"
    run_case "gas_spread_buffer_test.py" python3 gas_spread_buffer_test.py "$CDDA_SRC"
    run_case "item_snapshot_test.py" python3 item_snapshot_test.py "$CDDA_SRC"
    run_case "large_entity_churn_test.py" python3 large_entity_churn_test.py "$CDDA_SRC"
    run_case "ime_commit_chunk_test.js" node ime_commit_chunk_test.js "$CDDA_SRC"
else
    skip_case "idbfs_sync_test.js" "CDDA_SRC 未設定"
    skip_case "input_utf8_test.py" "CDDA_SRC 未設定"
    skip_case "key_repeat_test.py" "CDDA_SRC 未設定"
    skip_case "runtime_efficiency_test.py" "CDDA_SRC 未設定"
    skip_case "jspi_build_test.py" "CDDA_SRC 未設定"
    skip_case "sleep_save_test.py" "CDDA_SRC 未設定"
    skip_case "gear_guide_test.py" "CDDA_SRC 未設定"
    skip_case "treatment_highlight_test.py" "CDDA_SRC 未設定"
    skip_case "martial_arts_keybinding_test.py" "CDDA_SRC 未設定"
    skip_case "fire_neighbor_buffer_test.py" "CDDA_SRC 未設定"
    skip_case "gas_spread_buffer_test.py" "CDDA_SRC 未設定"
    skip_case "item_snapshot_test.py" "CDDA_SRC 未設定"
    skip_case "large_entity_churn_test.py" "CDDA_SRC 未設定"
    skip_case "mapbuffer_fixed_array_test.py" "CDDA_SRC 未設定"
    skip_case "monster_death_sweep_test.py" "CDDA_SRC 未設定"
    skip_case "monster_remove_dead_test.py" "CDDA_SRC 未設定"
    skip_case "monster_scan_test.py" "CDDA_SRC 未設定"
    skip_case "monster_snapshot_test.py" "CDDA_SRC 未設定"
    skip_case "mon_info_hotloop_test.py" "CDDA_SRC 未設定"
    skip_case "nearby_items_hash_test.py" "CDDA_SRC 未設定"
    skip_case "target_view_controls_test.py" "CDDA_SRC 未設定"
    skip_case "vehicle_collision_buffer_test.py" "CDDA_SRC 未設定"
    skip_case "vehicle_move_render_batch_test.py" "CDDA_SRC 未設定"
    skip_case "vehicle_turn_worklist_test.py" "CDDA_SRC 未設定"
    skip_case "vehicle_zone_cache_test.py" "CDDA_SRC 未設定"
    skip_case "visible_creature_position_test.py" "CDDA_SRC 未設定"
    skip_case "wind_blocker_neighbor_reuse_test.py" "CDDA_SRC 未設定"
    skip_case "ime_commit_chunk_test.js" "CDDA_SRC 未設定"
    skip_case "sleep_save_test.py" "CDDA_SRC 未設定"
    skip_case "gear_guide_test.py" "CDDA_SRC 未設定"
    skip_case "treatment_highlight_test.py" "CDDA_SRC 未設定"
    skip_case "martial_arts_keybinding_test.py" "CDDA_SRC 未設定"
    skip_case "fire_neighbor_buffer_test.py" "CDDA_SRC 未設定"
    skip_case "gas_spread_buffer_test.py" "CDDA_SRC 未設定"
    skip_case "item_snapshot_test.py" "CDDA_SRC 未設定"
    skip_case "large_entity_churn_test.py" "CDDA_SRC 未設定"
    skip_case "ime_commit_chunk_test.js" "CDDA_SRC 未設定"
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
