# Patch Ownership Map

Date: 2026-12-01. Derived mechanically from `ci/apply-patches.sh` order and each patch's `diff --git` headers.

**SSOT for apply order**: `ci/apply-patches.sh` (`PATCHES` manifest). This document is a map, not a second authority.
**Guard**: `node scripts/verify-static.mjs` fails when a patch on disk is not in the manifest, when the manifest lists a
missing patch, or when the documented order invariants below are violated.

## Apply order

| # | Patch | Size | Files touched | Creates files | Responsibility |
|---:|---|---:|---:|---|---|
| 1 | `mo-reader` | 4.9 KB | 3 | no | MMAP→MEMFS shim so .mo/zip reads work on Emscripten |
| 2 | `init-yield` | 6.0 KB | 1 | no | Yield during data loading and mod finalize (long init steps); merged from loader-yield + mod-finalize-yield in Round 42 — final tree byte-identical to the two-patch sequence |
| 3 | `world-yield` | 17.4 KB | 7 | no | Yield in worldgen/mapgen/overmap paths |
| 4 | `json-cache` | 8.3 KB | 3 | no | Immutable JSON cache root for repeated loads |
| 5 | `idbfs-debounce` | 7.3 KB | 1 | no | Debounce IDBFS sync + pagehide flush |
| 6 | `activity-and-ime` | 67.2 KB | 16 | yes | Web yield primitives + IME/text-input scopes (largest, creates files) |
| 7 | `input-queue` | 20.1 KB | 1 | no | Ordered input queue so keystrokes are not dropped |
| 8 | `activity-perf` | 22.9 KB | 3 | no | Chunked multi-turn activity progress |
| 9 | `runtime-efficiency` | 29.0 KB | 8 | no | Safe runtime efficiency; supersedes unsafe F-20 throttle |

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
| `src/sdltiles.cpp` | `world-yield` → `activity-and-ime` → `input-queue` → `runtime-efficiency` |
| `src/init.cpp` | `init-yield` → `activity-and-ime` |
| `src/game.cpp` | `world-yield` → `activity-and-ime` → `runtime-efficiency` |
| `src/do_turn.cpp` | `activity-and-ime` → `activity-perf` → `runtime-efficiency` |
| `src/input_context.cpp` | `world-yield` → `activity-and-ime` |
| `src/mapgen.cpp` | `world-yield` → `activity-and-ime` |
| `src/overmap.cpp` | `world-yield` → `activity-and-ime` |
| `src/ui_manager.cpp` | `world-yield` → `activity-and-ime` |
| `src/cata_web_yield.cpp` | `activity-and-ime` → `runtime-efficiency` |
| `src/cata_web_yield.h` | `activity-and-ime` → `runtime-efficiency` |
| `src/input_popup.cpp` | `activity-and-ime` → `runtime-efficiency` |

## Deletion Test — can any patch be merged away?

| Candidate | Verdict | Reasoning |
|---|---|---|
| Any single patch folded into another | **No, blocked** | Patches are line-anchored against pristine upstream CDDA 0.I. Merging changes hunk offsets for every later patch and cannot be verified without a full emsdk build. The patch *order* already provides the coupling that a merge would add. |
| `loader-yield` / `mod-finalize-yield` merged | **Done (Round 42)** | Both only touched `src/init.cpp`, sat consecutively in the manifest (positions 2–3), and shared one concern (init yielding). Merged into `init-yield` at position 2; proven by applying on a pristine 0.I tree — the final tree is byte-identical to the original two-patch sequence, and all later patches still apply. Compile re-validation via CI dispatch. |
| `activity-perf` + `runtime-efficiency` merged | **No** | `runtime-efficiency` explicitly records that it supersedes F-20's unsafe throttle; keeping them separate preserves that history and lets the unsafe variant be diffed away. |

## Blocked work (needs build verification)

Patch consolidation beyond the loader/mod-finalize merge needs the same treatment per group: prove the
merged file produces a byte-identical final tree on a real 0.I checkout, then re-validate with a full
CI build (emsdk 3.1.51/4.0.15). The four-patch `sdltiles.cpp` group is NOT a merge candidate: its
members are separated responsibilities (world yield, IME scopes, input queue, runtime efficiency)
whose layering is documented in the invariants above; merging them would recreate the coupling the
order already expresses, at ~133 KB of review surface.
