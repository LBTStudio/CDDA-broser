# Structural performance plan (measured, 2026-12-11)

The one-change loop (changes #1-#6, `CORE_FLOW_REPORT.md`) removed duplicate
work and capped wasm block size. Those are smoothing changes: input-to-frame
p95 fell 57.7 -> 12.4 ms under the 4x proxy and visible gaps halved, but
**turn throughput did not move** (turnDelta 21 before/after #5), and the
real-device reports remain: movement still feels heavy, and a save landing
mid-movement makes it visibly worse. This document lists the measured
ceilings and the structural tracks that attack total work rather than block
shape. Every track keeps the loop discipline: one change, identical move/read4
A/B (unthrottled + 4x throttle), keep-if-faster, revert-otherwise.

## 1. Evidence: where the time actually goes

### 1.1 Movement turn budget (symbol-resolved CDP profile, change-#5
namesec build, unthrottled; busy 2373 ms over the movement window)

| bucket | share | top entries (self time) |
|---|---|---|
| visibility/seen cache | 26.3% | `apparent_light_helper` 9.6, `apparent_light_at` 9.6, `field_at` 5.4 (eliminated by change #6), `update_visibility_cache` 1.5 |
| render (tiles + GL glue) | 21.0% | diffuse: `cata_tiles::draw` 1.3, `vertexAttribPointer`, `PrepQueueCmdDraw`, malloc under draw |
| lightmap build | 17.9% | `build_sunlight_cache` 5.3, `generate_lightmap` 2.6, `cast_horizontal_zlight_segment` ~4.4 combined |
| monster/NPC AI | 7.8% | `creature_tracker::flood_fill_zone` 4.0 |
| malloc / (program) | 7.3% | mostly `(program)` = unattributed wasm code |
| idle | 10.7% | |

Post-#6 re-profile confirms `field_at` gone; the remaining visibility
cluster (~21%) is the per-turn bubble scan itself.

### 1.2 The scan shape (source, with the kept probe)

`map::update_visibility_cache` walks **11 z-levels per turn** (z1 down to
z-9, `fov_3d_z_range`), each level scanning the full **132x132 = 17,424**
tiles, calling `apparent_light_at` per tile. The kept `visibility-narrow`
patch fills BLANK for levels whose seen+camera caches are entirely zero,
but within a lit level every tile still pays the full call chain
(`rl_dist`, `unimpaired_range()`, `get_avatar()`, helper). The lightmap
side regenerates via `generate_lightmap` -> `build_sunlight_cache`, which
rebuilds sunlight for ~21 z-levels from the top down **every turn** even
though its inputs are (natural light level, transparency/floor caches) -
exactly the latch shape of change #4.

### 1.3 Save path (measured + source)

- Quicksave serializes on the main thread: pending 435 ms (quicksave) to
  1042 ms (Save&Quit, 830 ms long task). IDBFS sync adds 1242-1692 ms
  wall (async, debounced, one-file-at-a-time reconcile already patched).
- Browser worlds are **uncompressed by default** (`options.cpp`
  `WORLD_COMPRESSION2` is `false` under `EMSCRIPTEN`), so
  `mapbuffer::save` takes the plain per-quad path: `std::filesystem::exists`
  + full JSON serialize + `write_to_file` for every quad in the bubble.
  Upstream's own comment records that the per-quad existence check alone
  approached 70% of mapbuffer save cost in one test.
- Save-window samples in earlier runs show `overmap::serialize` + `JsonOut`.
- The kept `autosave-input-defer` postpones the save while keystrokes are
  queued, but the `AUTOSAVE_TURNS/2` bound force-fires it under a held key;
  a save landing mid-mash is still the 435-1042 ms block.

### 1.4 Build/runtime facts

- No `-msimd128`, no LTO in the emcc flags.
- pthreads are compiled for the JSPI pair (`-pthread`, `PTHREAD_POOL_SIZE=4`,
  COOP/COEP via coi-serviceworker), but the 4-thread visibility probe hung
  after join and the 1-worker variant saved no wall time (main thread
  blocked in join while the worker did the same work serially).

## 2. Why micro-patching plateaued

Changes #1/#4/#5/#6 cut *duplicate* work and capped *block size*. What
remains is the *total* per-turn recompute (1.1/1.2), the save stall (1.3),
and the real-device gap the 4x proxy cannot observe. Attacking those
requires structural changes, listed below by measured leverage x risk.

## 3. Tracks

### Track A - save path (the user's explicit complaint)

- **A0 (measurement only, no rebuild)**: profile the quicksave window
  itself (`bench/playwright_game_measurement.mjs` argv[8]=`profile-save`)
  and attribute the 435-1042 ms to mapbuffer JSON vs `overmap::serialize`
  vs player save vs FS write. A0 numbers: see section 5.
- **A1 dirty-quad skip**: record each quad's content hash + file identity
  in a sidecar next to the save; on later saves, hash the quad's
  serialized output and skip `exists`+write when unchanged. Semantically
  safe (hash match => identical bytes; hash-miss => full save as today).
  Save cost becomes O(changed quads) instead of O(bubble). Sidecar loss
  degrades to today's behavior, never to data loss.
- **A2 frame-budget serialization**: the per-quad yield exists
  (`CATA_WEB_YIELD`); add a wall-clock budget so no single quad's JSON
  block exceeds the slice, and drop the synchronous popup redraw in
  `quicksave()`.
- **A3 idle-wall-clock deferral**: extend `autosave-input-defer` to
  postpone on "input seen within the last N seconds", not just a non-empty
  FIFO, so a held key never force-fires the save mid-mash; keep the
  bounded fallback.

### Track B - visibility/lightmap (44% of the turn)

- **B1 zero-visibility fast path (measured, REVERTED)**: implemented and
  CI-built (commit `1432ad5`), same-session A/B showed a small consistent
  regression (p95 15.7 -> 20.1 ms, long tasks 104 -> 128) - the per-tile
  `has_field_at` probe on 17,424 tiles x levels costs more than the
  `apparent_light_at` calls it saves on this scenario. Reverted; verdict
  recorded in `CORE_FLOW_REPORT.md`. The discovery stands: the kept
  per-level BLANK fill never fires because `clairvoyance_field` is always
  set (fd_clairvoyant exists in game data).
- **B2 diff-driven visibility**: `build_seen_cache` already rewrites the
  shadowcast each turn; diff old vs new per tile and recompute
  `apparent_light_at` only for changed tiles plus the
  `unimpaired_range` ring. Larger cut, medium semantic risk.
- **B3 sunlight-cache latch**: rebuild `build_sunlight_cache` only when
  natural light level or the transparency/floor caches changed (the
  change-#4 latch shape). Its self share is 5.3% plus callees.
- **B4 per-source incremental lightmap**: only if B1-B3 leave the cluster
  dominant; largest and riskiest.

### Track C - parallelism (infrastructure exists)

- **C1 pipelined visibility worker**: double-buffer the visibility caches;
  a worker computes turn N+1's caches while the main thread renders turn
  N. No join on the critical path - the failed probe's join is what
  neutralized it.
- **C2 PROXY_TO_PTHREAD**: move the whole game loop to a worker thread;
  the main thread only dispatches input and rAF. This is the systemic fix
  for *all* main-thread jank (simulation, save, GC). Gate: verify the
  SDL2 port + OffscreenCanvas path with emcc 3.1.51 before promising it.

### Track D - build-level systemic

- **D1 `-msimd128`** (one flag, one build): the 132x132 cache passes and
  light casts are the vectorization targets.
- **D2 LTO** (`-flto`).
- **D3 allocator** swap against the 7.3% malloc/(program) share.

### Track E - real-device gap (the root of "still feels slow")

- **E1 in-page perf HUD** behind `?perfhud=1`: frame p50/p95, per-turn ms,
  save ms, selected backend (JSPI/Asyncify), wasm memory. The user reads
  real-device numbers; the 4x proxy stops being the only evidence source.
- **E2 (user, still pending)**: `typeof WebAssembly.promising` in their
  browser console. `undefined` => their browser runs the Asyncify pair
  (~2x CPU cost) regardless of every wasm-side improvement.

## 4. Sequencing and protocol

A0 -> B1 -> A1 -> B3 -> D1 -> A2 -> B2 -> C1 -> C2. One change per build;
identical move-scenario profiled A/B + read4 + 4x throttle; keep-if-faster;
revert otherwise; every verdict recorded in `CORE_FLOW_REPORT.md`.

## 5. A0 result: save-window attribution

First pass (deployed change-#6 bundle, unthrottled, `argv[8]=profile-save`):
the profiled window covers the post-keyup drain of the 21 queued turns plus
the quicksave itself (`autosave-input-defer` working as designed - the F5
save lands only after the backlog drains, turn 5212802 -> 5212823, F5-to-
file-update 297.72 ms, .sav 98347 -> 101753 bytes).

Sampled 1657 ms in the window:

| bucket | share | top entries (self time) |
|---|---|---|
| other / unnamed wasm | 80.4% | (idle) 453 ms - includes the 250 ms-granularity save-change polling; wasm-function[64097] 95, [31262] 66, [50563] 53, [50558] 53 ms (names unresolved on the O2 build) |
| malloc/GC | 14.5% | (program) 192 ms + (garbage collector) 47 ms |
| save/serialization (JS side) | 3.8% | `lookupPath` 46, `getLocalSet` 5, `normalize` 5, `IDBFS.reconcile` 3, `stat` 2 ms |
| render | 0.1% | |

Named re-run (change-#5-stack O1 namesec bundle, same protocol): the
window's busy time decomposes as diffuse JSON serialization (~15-18%:
`JsonOut::write` + `printf_core` + ostreambuf), **overmap
re-serialization of every loaded overmap ~8.5%** (`overmap::serialize` +
`serialize_view` + `save_monster_groups` - `overmapbuffer::save` rewrites
all of them unconditionally), **JS-side FS/IDBFS ~11%** (`lookupPath`
probes, MEMFS writes, IndexedDB `put` + cursor), malloc/GC ~14%, idle 21%
(250 ms-granularity polling). Wall clock: F5 -> file update 297.7 ms,
file update -> sync start ~715 ms, sync 463.2 ms.

A1 decision from the attribution: the write/probe/flush share (~11% JS +
part of the diffuse JSON path) was implemented as change #8
(`save-hash-gate`: serialize, hash, skip the MEMFS write when the bytes
equal what this process last wrote, cache the existence answer) and
**measured, then reverted**: the save-tree write audit counted 102 of 138
files rewritten per F5 save including all 77 loaded quads, because
`map::save -> saven` stamps `last_touched = calendar::turn` on every
submap of the bubble at every save and `submap::store` writes
`turn_last_touched` per submap - the save format changes every quad's
bytes by construction, and the stamp cannot be dropped without breaking
actualize's decay catch-up on reload. The remaining save-stall work needs
a format-level change (incremental last_touched semantics or per-submap
dirty hashing with correct actualize semantics) - gameplay-risky, left
documented here as the open direction. The diffuse serialization itself
is Track A2 (frame-budget chunking).

Wall-clock decomposition of the same run (harness saveTiming):
F5 -> .sav file update **297.72 ms** (that includes the 21-turn backlog
drain before quicksave runs), F5 -> IDBFS sync start **1013.44 ms**, F5 ->
IDBFS sync complete **1476.61 ms** (the debounced sync itself 463.17 ms,
async). The serialization between file update and sync start is therefore
roughly **715 ms of main-thread wasm work** (maps quads + overmap + player
JSON) - the A1 target.

## 6. Untouched bottlenecks (carried from CORE_FLOW_REPORT)

- 71 MB gzipped cold-boot transfer for JSPI browsers.
- Worldgen 12-18 s renderer CPU (two kept patches; remaining clusters
  diffuse: changed-ids, tile-atlas creation).
- JSPI/Asyncify capability split: browsers without `WebAssembly.promising`
  keep the ~2x CPU Asyncify profile.


## 7. Held-key movement: measured mechanism and reviewed options (2026-12-13)

User report after the kept stack: "mashing improved, but holding the
movement key still feels laggy."

Measured mechanism: the input-queue patch already coalesces OS key
repeats - `filter_web_key_repeat` (sdltiles.cpp) consumes repeat events
into a single `pending_key_repeat` slot that materializes only when the
FIFO is idle, so a held key produces one move per turn with no backlog.
The felt lag while holding is therefore **the per-turn simulation rate
itself** (1 tile per turn; ~110 ms/turn on this host, ~450 ms at the 4x
proxy). Queue surgery cannot improve it - the queue is already
coalesced.

Reviewed options:

| option | mechanism | expected gain | effort / risk | verdict |
|---|---|---|---|---|
| **A. run movement mode (built-in)** | `move_modes.json`: run = `move_speed_multiplier` 2.0 vs walk 1.0 - 2x tiles per turn, costs stamina (ACTIVE_EXERCISE) and makes more noise | **2x travel speed - meets the 50% request for held-key travel** | zero (in-game movement-mode toggle) | **recommended now** |
| B. deferral-bound tunable | #13 measured: bound 20 = drain -8.5% but keypress-response p95 x2; bound 5 = p95 14.3 ms | up to -8.5% drain | zero (one constant) | documented tunable, pick per priority |
| C. pipelined visibility/lightmap worker (C1) | move the deferred rebuilds off the sim thread | removes most of the per-5-turn rebuild cost (~10-20% of a burst) | multi-day; pthread hang precedent | structural phase, needs design decision |
| D. WebGL renderer batching/instancing | the draw bucket (3-21% depending on cache state): PrepQueueCmdDraw, per-tile uploads | 5-15% of per-turn cost | multi-day, no gameplay risk | structural phase |
| E. monster-AI / zone incrementalization | flood_fill_zone 3.4% self / 7.6% subtree (already lazy upstream: fills only on invalidation or first-creature-per-zone), AI 8% total | 3-8% each | the BFS span loop cannot be usefully sliced: MessageChannel yields interleave input but the frame still blocks (the 142 ms block stays), and PAINT-resume adds a 16 ms wait per z-level (21 levels = +340 ms wall time, slower than the block - the #11 lesson) | **analyzed, dead end** |
| F. turn coalescing for held repeats | already implemented (repeat slot) | none - no backlog exists | - | done |

Recommendation: A gives the requested 50% for held-key travel today at
zero code cost (with a stamina/noise tradeoff the player controls);
the code-level options that remain are the structural phase (C/D) and
should be scheduled as such.


## 8. The remaining 50%: why the safe levers are exhausted, and the two structural designs (2026-12-13)

After 16 measured iterations (7 kept, 9 reverted), the queue-drain
throughput (turnDelta 21, drain elapsed -16%) is the unmet half of the
user's 50% request. The per-turn cost decomposition at the kept stack
(CORE_FLOW_REPORT.md final composition table) leaves no safe lever:

- The visibility/lightmap rebuild cluster (~31% of the window) is
  already deferred (every 20 turns during holds, #15+#13 deployed).
  Raising the bound further was measured (#13: drain -8.5%) but the
  rebuild then lands as one larger block - the tradeoff is documented,
  not a free win.
- The rebuild yields cannot be paint-resumed: a paint wait per yield
  (54 yields x 16 ms) spreads the rebuild to ~1.3 s and DELAYS the
  sprite update - the measured tradeoff direction is wrong for the
  complaint (the drawing lag), so the #17 implementation was discarded
  before a build.
- flood_fill BFS slicing: dead end (section 7 option E - MessageChannel
  does not cap the frame; PAINT adds wall time).
- emmalloc: incompatible with the pthread build.
- The remaining items (monster AI 8%, (program) 5.7% diffuse, malloc 7%,
  UI panels 5.1%) are each 5-8% with deep-surgery risk.

The two structural designs that can reach the requested 50%:

**Design 1 - incremental lightmap/visibility (B-track deep surgery).**
Today every rebuild recomputes O(bubble) = 132x132x21 tiles of light and
visibility per trigger (~400 ms unthrottled, once per 20 held turns at
bound 20). An incremental rebuild recomputes only tiles whose inputs
changed: a 1-tile player move changes the light inputs for O(light
radius) tiles, not the bubble. Design: keep the previous lm/seen arrays
plus a per-tile input stamp (terrain/furniture/field/light-source
generation); on rebuild, diff the input stamps and recompute only the
changed region, copying the rest. Risk: lighting correctness (the
shadowcast is order-dependent per z-level), the 3D vertical propagation,
and the seen-cache accumulation. Payoff: the rebuild drops from ~400 ms
to ~20-40 ms - the held-key frame spikes disappear AND the rebuild
stops dominating the drain. This is the only design that reduces the
per-turn cost itself. (Measured attempt, change #17, reverted: a per-tile
snapshot diff of seen/camera/lm plus neighbour and range relations found
almost nothing unchanged after a player move - the rebuilds that reach
this code run exactly because the player moved - so the diff overhead
remained while the saving did not. A region-based variant centred on the
player's movement would need fresh evidence before retrying.)

**Design 2 - pipelined visibility/lightmap worker (C1).** Move the
rebuild to a dedicated worker thread with double-buffered caches: the
worker computes turn N+1's caches while the main thread renders turn N.
The main thread never waits (no join on the critical path - the failed
4-thread probe blocked in join). Risk: SharedArrayBuffer/atomics across
the wasm heap, the JSPI + pthread interaction (the probe hung), and the
cache lifetime management. Payoff: the rebuild leaves the critical path
entirely (the frames stay at the sim+draw cost).

Both are multi-day efforts. Design 1 reduces the cost itself (helps
every device proportionally); Design 2 hides it (helps the main-thread
feel only). Design 1 is the recommended phase if the 50% throughput
request stands.

**Design 2 scoped prototype plan (recorded 2026-12-15, not attempted as
a single change).** Three gates, each its own measured iteration:

0. *Feasibility probe*: spawn one pthread worker lazily on first
   build_map_cache, hand it a checksum task over a snapshot copy of the
   visibility inputs, poll completion at existing CATA_WEB_YIELD sites
   (never join), discard the result. Pass criteria: no hang across the
   full protocol (boot, worldgen, move, save) on the JSPI build, and
   measured snapshot-copy cost. Known hazards this must clear first:
   the earlier 4-thread probe hung after join (section 1.4), and the
   Asyncify pair cannot link -pthread + ENVIRONMENT (ci/tune-makefile.sh
   applies -pthread to the JSPI pair only), so all worker code must be
   __EMSCRIPTEN_PTHREADS__-guarded with a synchronous fallback or the
   dual deploy breaks.
1. *Sunlight offload*: build_sunlight_cache has the cleanest snapshot
   (transparency/floor/outside caches + natural-light/sight-penalty
   scalars; terrain mutations bump the generation counter). Worker
   writes a sun_lm double buffer; main polls at yield points and falls
   back to the synchronous path whenever the generation changed since
   the snapshot was taken.
2. *Visibility offload*: needs the clairvoyant-tile bitset snapshot
   (change #20's construction), an aiming fallback to the sync path
   (helper's cant_see reads live state), and transparency snapshots for
   the opaque-neighbour checks.

Decision needed from the user before phase 1+: worker results land one
rebuild late by design (monsters then act on the previous turn's
visibility), the same staleness family the kept deferrals already
accept during bursts (bounded 20 turns) but now applied on every turn.
Expected protocol-visible gain is in long-task/frame metrics, not drain
elapsed (the protocol's 80 ms key spacing leaves the main thread idle
~46% of the window; see change #23's lesson).

**Phase-2 semantics-preserving variant measured (change #44,
2026-12-18, reverted):** opportunistic adoption (result used only when
snapshot inputs verify byte-identical, sync fallback otherwise) is
neutral in the protocol (median-of-3 drain +0.4%, burst slightly
worse) for a structural reason: during movement the cast origin
changes every turn, so verified adoption essentially never fires where
the work is. The opportunistic form is closed.

**Principle (user directive, 2026-12-18): no turn-delayed results.**
Worker/offload results must never be adopted stale by even one turn -
the stale-adoption form of Design 2 is closed permanently, not merely
deferred. Verified-adoption (zero-staleness) forms remain allowed in
principle, but #44 measured the only viable one neutral, so Design 2
as a whole is closed unless a zero-staleness variant with a measured
adoption path appears.
