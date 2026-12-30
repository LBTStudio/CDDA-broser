# Patch Ownership Map

Date: 2026-12-10. Derived mechanically from `ci/apply-patches.sh` order and each patch's `diff --git`/`+++ b/` headers.

**SSOT for apply order**: `ci/apply-patches.sh` (`PATCHES` manifest). This document is a map, not a second authority.
**Guard**: `node scripts/verify-static.mjs` fails when a patch on disk is not in the manifest, when the manifest lists a
missing patch, or when the documented order invariants below are violated.

## Apply order

| # | Patch | Size | Files touched | Creates files | Responsibility |
|---:|---|---:|---:|---|---|
| 1 | `mo-reader` | 4.9 KB | 3 | no | MMAP→MEMFS shim so .mo/zip reads work on Emscripten |
| 2 | `init-yield` | 6.1 KB | 1 | no | Yield during data loading and mod finalize (long init steps); merged from loader-yield + mod-finalize-yield in Round 42 — final tree byte-identical to the two-patch sequence |
| 3 | `world-yield` | 17.8 KB | 7 | no | Yield in worldgen/mapgen/overmap paths |
| 4 | `json-cache` | 8.3 KB | 3 | no | Immutable JSON cache root for repeated loads |
| 5 | `idbfs-debounce` | 7.3 KB | 1 | no | Debounce IDBFS sync + pagehide flush |
| 6 | `activity-and-ime` | 67.2 KB | 16 | yes | Web yield primitives + IME/text-input scopes (largest, creates files) |
| 7 | `input-queue` | 20.9 KB | 1 | no | Ordered input queue so keystrokes are not dropped |
| 8 | `activity-perf` | 22.9 KB | 3 | no | Chunked multi-turn activity progress |
| 9 | `runtime-efficiency` | 45.1 KB | 15 | no | Safe runtime efficiency; supersedes unsafe F-20 throttle |
| 10 | `snapshot-sharing` | 9.3 KB | 7 | no | Eliminate redundant creature scans and share immutable item ancestry/snapshots; merged from monster-snapshot + item-snapshot in Round 45 — final tree byte-identical to the two-patch sequence |
| 11 | `gear-guide` | 22.4 KB | 3 | no | Clothing advisor reachable and conservative |
| 12 | `browser-runtime` | 12.8 KB | 7 | no | Prevent mouse movement from bypassing activity pacing |
| 13 | `mapbuffer-fixed-arrays` | 2.4 KB | 1 | no | Fixed arrays for four-submap save setup |
| 14 | `visible-creature-position-cache` | 1.6 KB | 1 | no | Cache positions during visible-creature filtering |
| 15 | `large-entity-churn` | 5.2 KB | 2 | no | Reduce cost of large monster/object churn |
| 16 | `visibility-zlevel-slice` | 5.5 KB | 1 | no | Serial per-z-level visibility pass with budgeted yields (replaces the pthread probe: 4-thread hung after join `72cd1e0`, 1-worker saved no wall time); keeps the BLANK-fill narrowing |
| 17 | `target-view-controls` | 2.4 KB | 2 | no | Restore targeting view; enable keyboard panning |
| 18 | `treatment-highlight` | 2.2 KB | 3 | no | Amber selection background for the treatment body-part menu only; on main it was applied by a special-cased block after the manifest loop, folded into the manifest at the end in Round 43 |
| 19 | `overmap-safe-zone-scan` | 2.9 KB | 1 | no | O(safe locations) monster-safety check in overmap placement (replaces the per-tile `(2r+1)²` hash lookups) |
| 20 | `mapgen-phase-counting-sort` | 2.9 KB | 1 | no | Stable counting sort by `mapgen_phase` in the two mapgen sort sites (identical final order by construction) |
| 21 | `turn-slice-yield` | 1.6 KB | 1 | no | Slice the lightmap regeneration (`generate_lightmap` submap loop, `build_sunlight_cache` z-level loop) so one rebuild cannot freeze the frame |
| 22 | `autosave-input-defer` | 4.8 KB | 2 | no | Defer the autosave while the input FIFO is non-empty (bounded by `AUTOSAVE_TURNS/2` postponed turns), so the multi-hundred-ms save block lands between actions, not behind queued keystrokes |
| 23 | `lightmap-input-latch` | 7.0 KB | 4 | no | Regenerate the lightmap only when an input changed (seen cache, field/item mutation latch, quantized natural light, player position, mobile-light presence) - the draw path no longer re-runs `generate_lightmap` from identical inputs (lightmap cluster = ~51% of throttled long-task samples) |
| 24 | `clairvoyance-field-gate` | 1.2 KB | 1 | no | Gate the per-tile clairvoyance `field_at` lookup behind the `has_field_at` bitset check (field_at = 5.4% of the movement window, ~17424 calls/turn, mostly on field-less tiles) |
| 25 | `input-burst-defer` | 3.0 KB | 1 | no | While keystrokes are queued (bounded 5), skip the per-turn visibility pass and lightmap rebuild - they are superseded before the player can act on them and rebuilt on the first idle call (visibility 26.3% + lightmap 17.9% of the movement window) |
| 26 | `held-repeat-defer` | 2.8 KB | 2 | no | Extend the burst deferral gate to held-key repeats: movement_input_pending() = FIFO OR the coalesced repeat slot - during a hold the per-turn visibility/lightmap rebuilds are deferred too (they ran every held turn; 17.9%+5.1%+5.3% of the window) |
| 27 | `lm-pos-latch` | 6.6 KB | 1 | no | Decouple bare player movement from lightmap regen: the latch keys on the transparency-derived dirty snapshot taken before player-position/range/moncam components fold into seen_cache_dirty, and player movement only dirties the lm when a light source is actually carried (onfire/haslight/active_light), with carried-light state changes always dirtying (change #19) |
| 28 | `input-queue-cap` | 2.0 KB | 1 | no | Bound pending_input_queue_max 64 -> 12 in sdltiles.cpp so post-release backlog drain is capped at ~12 turns (real-device hold report: lag ~ hold duration; overflow still drops oldest) (change #25) |
| 29 | `defer-bound-5` | 2.2 KB | 1 | no | Restore the burst-deferral bound 20 -> 5 turns at both sites (update_visibility_cache, lightmap latch): the 20-turn bound deployed by change #13 left the held-key display up to 20 turns stale (real-device FAIL 2026-12-15); drain cost from #13 accepted (change #26) |
| 30 | `free-boot-data` | 3.6 KB | 3 | no | Opt-in (?memfree=1) free of the resident boot-data copies: the first do_turn calls cata_web::free_boot_data() (EM_ASM to the shell), which unlinks /data/json + /data/raw (42.26MB / 3055 files measured). Default is a no-op so late-session readers are unaffected (change #42) |
| 31 | `lazy-mods` | 4.6 KB | 3 | no | Lazy mod payload fetch (change #51): load_mods_from awaits cata_web::ensure_lazy_mods() (EM_ASYNC_JS) before enumeration; shell-side ensureLazyMods fetches+unpacks mods-lazy/<id>.zip until every deferred mod is materialized (?lazymods=1 opt-in) |
| 32 | `mi-stats` | 3.9 KB | 3 | no | mimalloc stats snapshot (change #52 experiment): do_turn calls cata_web::dump_mi_stats() (mimalloc builds only), copying reserved/committed/allocated current+peak and purged bytes into __cddaMeasure.miStats for the harness sampler |
| 33 | `save-chunk` | 2.6 KB | 2 | no | Yield inside the save serialization: game::serialize_json between member sections, overmap::serialize_view per z-layer, map::save per submap write-back - the 5 s-class throttled save block becomes 16 ms slices (named save-window attribution: overmap serialize ~8.5%, player save unbroken) |

## Order invariants (load-bearing, asserted by CI)

| Invariant | Why | Guard |
|---|---|---|
| `activity-and-ime` precedes `input-queue` | `input-queue` rewrites `sdltiles.cpp` hunks that `activity-and-ime` introduced (`pump_events` / `CATA_WEB_YIELD`) | `verify-static` |
| `activity-and-ime` precedes `activity-perf` | progress-message hooks added by `activity-and-ime` are consumed by `activity-perf` | `verify-static` |
| `activity-and-ime` precedes `runtime-efficiency` | `runtime-efficiency` extends `cata_web_yield` and input scopes created by `activity-and-ime` | `verify-static` |
| `world-yield` precedes `activity-and-ime` | `activity-and-ime` replaces commented yield markers with the real macro | `verify-static` |
| `activity-perf` precedes `runtime-efficiency` | documented in the patch header ("Apply after activity-perf") | `verify-static` |

Changing the order is a build-affecting change: it requires a full emsdk + patched-CDDA build to validate.

## Shared-file overlap

Files touched by more than one patch. Every entry is a potential textual conflict if the order changes, and a
reason to keep patch responsibilities narrow rather than adding a new patch that re-reaches into the same file.

| File | Touching patches (apply order) |
|---|---|
| `data/raw/keybindings.json` | `gear-guide` → `target-view-controls` |
| `src/activity_actor.cpp` | `activity-perf` → `runtime-efficiency` |
| `src/cata_tiles.cpp` | `milestone-dumps` → `milestone-sheets` → `milestone-phases` → `sheet-arena` |
| `src/cata_web_yield.cpp` | `activity-and-ime` → `runtime-efficiency` → `browser-runtime`  →`free-boot-data`  →`lazy-mods`  →`mi-stats` |
| `src/cata_web_yield.h` | `activity-and-ime` → `runtime-efficiency` → `browser-runtime`   →`free-boot-data`  →`lazy-mods`  →`mi-stats` |
| `src/character.cpp` | `runtime-efficiency` → `visible-creature-position-cache` |
| `src/creature.cpp` | `runtime-efficiency` → `sees-light-hoist` |
| `src/creature_tracker.cpp` | `snapshot-sharing` → `large-entity-churn` → `creature-at-char` |
| `src/do_turn.cpp` | `activity-and-ime` → `activity-perf` → `runtime-efficiency` → `browser-runtime` → `autosave-input-defer`  →`free-boot-data`   →`mi-stats` |
| `src/game.cpp` | `world-yield` → `activity-and-ime` → `runtime-efficiency` → `snapshot-sharing` → `milestone-dumps` |
| `src/init.cpp` | `init-yield` → `activity-and-ime` |
| `src/input_context.cpp` | `world-yield` → `activity-and-ime` |
| `src/input_popup.cpp` | `activity-and-ime` → `runtime-efficiency` |
| `src/main.cpp` | `idbfs-debounce` → `runtime-efficiency` → `browser-runtime` |
| `src/map.cpp` | `browser-runtime` → `large-entity-churn` → `visibility-zlevel-slice` → `lightmap-input-latch` → `input-burst-defer` → `held-repeat-defer` →`lm-pos-latch` →`defer-bound-5` →`save-chunk` |
| `src/mapbuffer.cpp` | `browser-runtime` → `mapbuffer-fixed-arrays` |
| `src/lightmap.cpp` | `turn-slice-yield` → `clairvoyance-field-gate` |
| `src/mapgen.cpp` | `world-yield` → `activity-and-ime` → `mapgen-phase-counting-sort` |
| `src/savegame.cpp` | `snapshot-sharing` → `save-chunk` |
| `src/overmap.cpp` | `world-yield` → `activity-and-ime` → `overmap-safe-zone-scan` |
| `src/sdltiles.cpp` | `world-yield` → `activity-and-ime` → `input-queue` → `runtime-efficiency` → `autosave-input-defer` → `held-repeat-defer`  →`input-queue-cap` |
| `src/ui_manager.cpp` | `world-yield` → `activity-and-ime` |

## Deletion Test — can any patch be merged away?

| Candidate | Verdict | Reasoning |
|---|---|---|
| Any single patch folded into another | **No, blocked** | Patches are line-anchored against pristine upstream CDDA 0.I. Merging changes hunk offsets for every later patch and cannot be verified without a full emsdk build. The patch *order* already provides the coupling that a merge would add. Proven exceptions are the consecutive same-concern pairs merged in Rounds 42/45, each with byte-identical-tree proof plus CI re-validation; anything else stays separate. |
| `loader-yield` / `mod-finalize-yield` merged | **Done (Round 42)** | Both only touched `src/init.cpp`, sat consecutively in the manifest (positions 2–3), and shared one concern (init yielding). Merged into `init-yield` at position 2; proven by applying on a pristine 0.I tree — the final tree is byte-identical to the original two-patch sequence, and all later patches still apply. Compile re-validation via CI dispatch. |
| `activity-perf` + `runtime-efficiency` merged | **No** | `runtime-efficiency` explicitly records that it supersedes F-20's unsafe throttle; keeping them separate preserves that history and lets the unsafe variant be diffed away. |
| `monster-snapshot` / `item-snapshot` merged | **Done (Round 45)** | Consecutive positions, one concern (immutable snapshot sharing for creatures/items). Merged into `snapshot-sharing`; proven byte-identical final tree on a pristine 0.I checkout including the source-anchored steps, then CI re-validated. |
| `world-yield` + `activity-and-ime` merged | **No** | Deliberate two-step layering: world-yield introduces commented yield markers in worldgen paths, activity-and-ime replaces them with the real macro and adds the IME scopes (documented order invariant). Merging (mechanically possible — interleaved json-cache/idbfs-debounce touch none of their shared files) would erase that introduction history and grow one patch to ~85 KB across 23 files for no complexity reduction. |
| The four `sdltiles.cpp` patches merged | **No** | world-yield → activity-and-ime → input-queue → runtime-efficiency are separated responsibilities (worldgen yielding, IME scopes, ordered input queue, runtime efficiency) whose layering the invariants express; a ~133 KB combined patch recreates the coupling the order already provides. |
| `mapbuffer-fixed-arrays` + `visible-creature-position-cache` merged | **No (conclusive, Round 61)** | Consecutive by addition order only: map save-setup storage (src/mapbuffer.cpp) vs visibility filtering (src/character.cpp) are different subsystems with different concerns; adjacency is not commonality. Round 61 proved a concatenated combined patch is byte-identical to the two-patch sequence (sha256 mapbuffer.cpp c6366478…, character.cpp e9d4ad83… from the after-#12 state, patches 15–17 applying cleanly atop) — so the rejection is semantic, not mechanical: merging would couple two unrelated concerns into one file for a one-file saving, against the no-uniformity-merges rule. Revisit only if both patches come to share a concern. |
| `large-entity-churn` + `target-view-controls` merged | **No** | Performance churn reduction vs targeting-view UI restoration — unrelated concerns, consecutive by accident. |
| `gear-guide` + `browser-runtime` merged | **No** | Clothing-advisor UI vs input-pacing runtime glue — unrelated concerns. |

## Consolidation method (build verification available via CI dispatch)

Any further consolidation needs the same treatment per group: prove the
merged file produces a byte-identical final tree on a real 0.I checkout, then re-validate with a full
CI build (emsdk 3.1.51/4.0.15). The four-patch `sdltiles.cpp` group is NOT a merge candidate: its
members are separated responsibilities (world yield, IME scopes, input queue, runtime efficiency)
whose layering is documented in the invariants above; merging them would recreate the coupling the
order already expresses, at ~133 KB of review surface. The manifest union with main's nine additional
patches (18 total, treatment-highlight folded in from its special-cased block) was validated by
applying the full merged manifest on a pristine 0.I tree in Round 43. `monster-snapshot` +
`item-snapshot` were merged the same way in Round 45 (consecutive positions, one concern:
immutable snapshot sharing; byte-identical final tree, CI re-validated).
