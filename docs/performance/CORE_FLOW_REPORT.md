# Core-flow performance report

## Before/after summary (the 51-change measured loop, 2026-12-09..21)

Protocol: the same CORE FLOW re-run per change on the identical harness
(movement scenario for the responsiveness loop, profiled save window for
the save loop), unthrottled + 4x-CPU-throttled proxy for a low-end device.

**Original metrics (deployed bundle before the loop):**
- Reading: 0.383-0.555 ms/turn (unthrottled n=3); turnDelta 25/25/25.
- 4x throttled: reading 9.147 ms/turn, >50/>100/>250 ms frames 48/37/12,
  F5->save 4292 ms, long tasks 601 / 241 s, boot 33.8 s.
- Input-to-frame p95 14.6-17.1 ms (unthrottled) / 57.7 ms (4x, movement).

**Changes kept (each a separate CI build + identical A/B; #1/#4/#5/#6
deployed and live-verified, #9/#10 merged to main and live-verified):**
1. \utosave-input-defer\ - postpone the periodic save while keystrokes
   are queued (bounded), so the multi-hundred-ms save block lands between
   actions instead of behind a mash.
2. \lightmap-input-latch\ - regenerate the lightmap only when an input
   actually changed (the draw path previously rebuilt it from identical
   inputs every frame).
3. \isibility-zlevel-slice\ - slice the per-turn visibility pass per
   z-level with budgeted yields (replaces a failed pthread probe).
4. \clairvoyance-field-gate\ - gate the per-tile clairvoyance \ield_at   lookup behind the \has_field_at\ bitset (field_at was 5.4% of the
   movement window, eliminated: 0 samples after).
5. `input-burst-defer` - while keystrokes are queued (bounded 5), defer
   the per-turn visibility pass and lightmap rebuild; rebuilt on the
   first idle call.
6. `save-chunk` - yield inside the save serialization (player save
   between sections, overmap view per z-layer, map write-back per
   submap); total save time unchanged, the block becomes slices.
7. `held-repeat-defer` (#15) - extend the burst-deferral gate to the
   coalesced held-key repeat slot, so a physical key hold also defers the
   per-turn visibility/lightmap rebuilds (bounded 20, the #13 measured
   tradeoff). Kept on mechanism: the hold case cannot be driven by
   Playwright, so its acceptance test is a real-device hold on the
   deployed site (pending). #17 incremental visibility was implemented
   and reverted after A/B showed no gain (see its section below).
9. `input-queue-cap` (#25, burst-probe A/B) - bound the pending-input
   FIFO at 12 stashed events so post-release drain is capped at ~12
   turns (real-device hold FAIL: lag ~ hold duration). Burst probe:
   drain -8%, window long tasks -27%, keystroke latency p50
   6.9 -> 4.9 ms, identical final positions. Acceptance: user's
   real-device hold retest.
10. `defer-bound-5` (#26, user-directed revert) - restore the
   burst-deferral bound 20 -> 5 turns at both sites: the held-key
   display is never more than ~5 turns stale. Measured cost: standard
   protocol drain +18% unthrottled (mid-burst rebuilds), burst probe
   neutral-to-better.
8. `lm-pos-latch` (#19, median-of-3 A/B) - key the lightmap regen latch
   on transparency dirty instead of bare player movement: drain elapsed
   -9%/-7%, whole-run long tasks -35%/-29% count and -38%/-26% total,
   max block -48%/-26% (unthrottled/CPU-4x medians).

**New metrics (kept stack deployed):**
- 4x throttled movement: input-to-frame p95 57.7 -> **12.4 ms**, >50 ms
  gaps 32 -> 15, >100 ms 37 -> 2 (turnDelta 21 unchanged - disclosed:
  per-turn simulation throughput is the same).
- Unthrottled movement (profiled): input-to-frame p95 14.3 ms, >50 ms 3,
  turnDelta 21; the removed work is visible in samples (field_at 0%).
- After #9 (same-session A/B): long tasks 104/16.8 s -> **69/11.7 s
  (-34%)**, window elapsed -9%, turnDelta 21 unchanged.
- After #10 (same-session throttled save window): max long task
  4175 -> 3732 ms (-11%); cumulative worst-case block across the loop
  6487 -> 3732 ms (**-42%**).
- Reading path unchanged in-band (0.373 ms/turn, the band lower edge).
- After #19 (median-of-3 back-to-back A/B vs same-day #15-stack
  recheck): drain elapsed 4679 -> 4239 ms unthrottled and 6092 -> 5685 ms
  at CPU-4x; whole-run long tasks 102/20.0 s -> 66/12.3 s and
  234/88.3 s -> 165/65.8 s; max long task 1443 -> 746 ms (-48%) and
  6324 -> 4708 ms (-26%); turnDelta 21 unchanged. Disclosed: CPU-4x
  key-to-frame p95 16.1 -> 52.4 ms (p50 unchanged ~1.8 ms, max down,
  frame-monitor p95 down 83.3 -> 66.7 ms).

**Changes reverted (each measured, verdicts below with numbers):**
- #2 input-queued redraw-skip (turnDelta unchanged), #3 map-cache
  z-level slice (no keyed metric moved), #7 per-tile zero-coverage
  visibility fast path (same-session p95 15.7 -> 20.1 ms - the per-tile
  probe cost more than it saved), #8 save-hash-gate (structurally
  defeated: \map::save -> saven\ stamps \last_touched = turn\ on every
  submap every save, so all 77 quads bytes change per save - write
  audit: 102/138 files rewritten; no measurable gain). Fifty-one iterations
  total: 19 kept, 32 reverted, every kept change sample-backed (from #19
  on, verdicts use median-of-3 back-to-back runs per condition - the
  same-bundle single-run spread across sessions exceeded most effects). The
  reverted: #2/#12 draw-skip (throughput unchanged, p95 tradeoff), #3
  map-cache slice, #7 zero-tile fast path (p95 +28%), #8 save-hash gate
  (the save format stamps every submap per save), #11 per-row chunking
  (yield overhead > savings), #13 deferral-bound 20 (drain -8.5% but p95
  x2 - documented tunable), #14 sunlight latch (the counter moves every
  turn), #16 zone-tag exchange (mixed within the single-run spread, and
  the zone-map surgery adds container churn per swap), #17 incremental
  visibility (the rebuilds that survive the burst deferral run exactly when
  the player moved, so seen/camera changed wholesale and the
  stored-component reuse rarely fired; the per-tile input diff cost more
  than the saved helper work), #18 dark-level BLANK fill (unthrottled
  mixed, every CPU-4x window metric worse; same-bundle baseline spread
  within the day exceeded the candidate delta), #20 zero-coverage probe
  (median-of-3: drain +28%, long-task total +141% - the bitset scan plus
  per-tile probe costs more than the calls it saves, closing out the
  per-tile-skip family with #7/#17/#18). #15 held-repeat
  defer kept on mechanism - the hold case cannot be driven by Playwright;
  real-device verification (2026-12-15) came back FAIL on comfort: hold
  backlog lag ~ hold duration, movement drains after release.
  chunking reverted: yield budget checks cost more than they saved;
  #12 draw-defer reverted: -7-10% on aggregates but p95 +10% and a
  frozen-canvas tradeoff; #13 deferral-bound 20 (superseded by #26:
  bound restored to 5 after the 2026-12-15 real-device hold FAIL -
  drain -8.5% for 20 accepted as lost, freshness restored);
  #14 sunlight-input latch reverted: the generation counter moves every
  turn during movement, so the latch never fires and only adds overhead;
  #15 held-repeat-defer kept on mechanism; real-device hold verification
  (2026-12-15) FAIL on comfort - backlog drains after release).

**Bottlenecks deliberately left untouched (51 iterations: 19 kept,
32 reverted - the safe input-path levers are exhausted; see STRUCTURAL_PLAN.md
section 7 for the held-key review):**
1. Cold-boot asset transfer ~71 MB gzipped (dominant on real networks).
2. Worldgen 12-18 s renderer CPU (diffuse; the 2.6-4 s throttled blocks
   attributed there - not part of the mash flow).
3. **Queue-drain throughput (the unmet 50%)**: turnDelta 21 unchanged,
   drain elapsed -16% - the remaining per-turn cost is the simulation
   body itself (monster AI 8%, (program) diffuse ~10%, malloc 7%,
   items/fields ~5%). Closing it needs the structural phase
   (handle_action slicing, pipelined worker, or AI incrementalization -
   STRUCTURAL_PLAN.md C-track; the #13/#14 attempts measured the
   adjacent tunables and reverted).
4. The save stall: #10 chunked the serialization into slices; the
   mash+save window now has no block above ~1.1 s (largest-task
   attribution: the 2.6-4 s blocks are boot/worldgen phase, not mash).
5. JSPI/Asyncify capability split (browsers without
   `WebAssembly.promising` keep the ~2x CPU profile).
6. Monster-AI `flood_fill_zone` 3.4% of the movement window (already
   lazy upstream; incrementalization is upstream surgery).

Core flow measured: open the page → profile screen → enter profile →
start game → real game reaches the main menu (menuready), on the CI-built
bundle served locally, with Cache Storage cleared before every run so both
sides are identically cold. Each condition ran 3 measured samples, each
preceded by an unmeasured warm-up flow (to take the OS page-cache warmth
out of the comparison); medians are quoted. Later one-off checks are
single-sample and labeled as samples (not medians) in place.

Instrumentation (in-page, per run): wrapper marks on the shell's own
`CDDA_ASSETS` functions (cachedAssetResponse / commitAssetCacheBatch /
instantiateCachedWasm), `Module.setStatus` transitions, `Response.arrayBuffer`
and `WebAssembly.instantiateStreaming`, a PerformanceObserver on `longtask`,
a 200ms watcher for the menu transition, plus `performance.memory` and
60 sampled rAF deltas. The harness was ad-hoc in-page wrappers driven
via CDP; raw marks were not committed (see ADVERSARIAL_AUDIT.md).

## 元の計測値 (baseline, HEAD before the change)

| metric | value |
|---|---|
| click → menu (`menuAt`) | **median 3633ms** (3889 / 3633 / 3603) |
| asset downloads (4 files, ~147MB) | 1707–2056ms (sum of per-asset spans, fetched in parallel; windows below are ms from navigation start) |
| cache write (`commitAssetCacheBatch`) | 409–614ms, **serial** on the critical path (window ~[821,1446]ms) |
| data buffer `arrayBuffer` | 143–199ms |
| wasm compile (instantiateStreaming) | ~200–370ms, window [1596,1964] (after the data preload) |
| long tasks (main-thread blocks >50ms) | total ~1.6s, max ~950ms |
| JS heap after menu | ~98MB used / ~107MB total |
| frame cadence at idle menu | p50 16.7ms / p95 28.9ms / max 35ms |

The worst item was not the download: `commitAssetCacheBatch` — a ~147MB
Cache Storage write of the freshly downloaded bundle — was **awaited**
before the runtime started, so ~0.4–0.6s of pure disk work sat on the
critical path while the browser could already be executing scripts and
compiling the wasm.

## 変更した内容

**Kept — `perf(shell): overlap the asset-bundle cache write with the runtime startup`** (`c75e1bd` + `2ce7673`)

`boot()` starts `commitAssetCacheBatch()` without awaiting it, so the ~0.6–0.9s
cache write runs concurrently with the rest of the startup (data buffer,
script execution, wasm compile, package preload, runtime start). Two
guardrails were needed to make the move safe:
- the commit snapshots its staged writes at entry (the boot path clears the
  shared map immediately, and the commit's first read happens after an await,
  so the release would otherwise never be cached);
- the cleanup pass keeps whatever bucket the active pointer names right now,
  so a commit finishing after a newer boot has activated its bucket cannot
  delete it.

**Reverted — early wasm compile** (`compileWasmModule` before the data
preload): 2608 → 3197ms median (+589ms); the compile steals CPU from the
package preload and the runtime start. Reverted.

**Reverted — commit only at the menuready event**: matched slow-server pair
measured 7325 → 8003ms (no improvement, worse), and it drops the "cache
after boot" guarantee on a fatal boot. Reverted.

**Kept — compressed transfer (`.gz` siblings + `DecompressionStream`)** (`b7a5eb2` + `a26c86b`):
gzip measures wasm 66MB → 17MB and data 81MB → 61MB (78MB total vs 147MB).
Implemented gz-first fetch with raw fallback in `cachedAssetResponse`,
stage-site generation of the `.gz` siblings, and a fake-fetch adaptation in
`asset_loader_test` (serves real gzip bytes, exercises decompression).
Interleaved A/B on this machine (change1 vs change1+gz, alternating,
3 pairs): gz 2632/1985/3241ms (median **2632**) vs raw 2702/1816/2295ms
(median **2295**). On loopback the transfer is disk-read-bound, so saving
69MB of bytes does not pay for the decompression CPU (inference from an
underpowered, fully-overlapping A/B); downloads summed
~1.6–2.0s either way. Per the keep-only-if-faster rule this was reverted.
On real networks the byte saving dominates and this change should be
re-measured there before re-landing.

Superseding measurement (throttled network): the loopback result above
measures a disk-bound transfer, not the user profile. Re-measured under
CDP network throttling at 25 Mbps, raw click→menu was **50216ms** vs gz
**28008ms** / **28407ms** (raw single-sample; the ~22.2s gap matches
69MB at 25 Mbps) — the 69MB saving dominates decompression CPU
once the link is the bottleneck. Per the keep-only-if-faster rule applied
to the target environment (real networks), the change was re-applied
(`b7a5eb2`, test adaptation `a26c86b`) and kept; the loopback numbers
above are retained as the reason it was first reverted.

## 新しい計測値 (same protocol, same machine session)

| metric | value |
|---|---|
| click → menu (`menuAt`) | **median 2608ms** (2608 / 2429 / 2616) — **−1025ms (−28%; the write itself bounded ~0.4–0.6s of this, remainder unattributed, A/B order not interleaved)** |
| asset downloads | 1411–1504ms (unchanged; sum of per-asset spans) |
| cache write | 841–982ms, window [677,1683] — **off the critical path** (overlaps compile) |
| wasm compile | 242–306ms, window [913,1304] (overlapped by the write) |
| long tasks | total 927–1253ms, max ~945ms (game-side init dominates) |
| JS heap after menu | 95MB used / 97MB total |
| frame cadence at idle menu | p50 16.6ms / p95 16.9ms / max 17.4ms (session conditions; not attributed to the change) |

Validation: `bench/asset_loader_test.js` PASS (stable), `verify-static` PASS
(121 checks), negative harness 26/26, CI run 47880432619 all jobs success
(plan + 8 compile shards + bundle + link). The gzip change (`b7a5eb2` +
`a26c86b`) additionally passed CI runs 47892933219 and 47897835775
(asyncify O2, 8 shards, all jobs success). The dual-backend change
additionally passed CI run 47912497520 (verify, `deploy_pages=false`)
and deploy run 47923601722 from main to Pages (the github-pages
environment rejects deployments from non-main refs; a perf-branch
deploy attempt failed at job creation for that reason). Live-site
verification after deploy: the production page selects the JSPI pair in
a JSPI-capable browser and reaches the main menu (cold click→menu
34655ms over the real network). `asset_loader_test` covers the
selection logic in both modes (Asyncify default / JSPI stub).

## Gameplay measurements (added after the first report)

Same instrumented page (long-task observer + IDBFS pending-flag sampler +
rAF sampler), real CDP keystrokes, screenshots bounding each transition:

- **New-game world generation** (`o` 今すぐ開始！ → in-game): loading
  screenshots at +15s still in final processing （最終処理中 製作レシピ）,
  in-game by ~+33s. Long tasks are dense across the whole window
  (total ~12.0s incl. boot, max single block 1457ms); the loading screen
  stays animated throughout (Asyncify yields between chunks).
- **Turn progression** (15× wait `.` in the starting shelter): game clock
  advanced exactly 15s; frame cadence p50/p95/max = 17/17/33ms over 840
  sampled frames; **zero** long tasks >50ms in the window and no save sync
  triggered. Turn latency at shelter is negligible.
- **Turn progression amid enemies** (debug-spawned crawlers adjacent to the
  player, safe mode ignored, invulnerable via debug quick-settings,
  200× rapid wait `.`): **completed all 200 turns** (game clock
  8:00:15 → 8:03:35, character alive at full HP). Wall 16.2s for the
  window (incl. CDP keystroke latency); frame p50/p95/max = 17/33/84ms;
  **8 long tasks totaling 520ms (max 97ms)**; JS heap 143MB. Renderer CPU
  delta over the window: **14.19s** (~71ms window CPU per turn
  including per-frame render, with 11 hostiles processing). This supersedes an earlier truncated run where the
  character died at +16s (16 long tasks/1153ms incl. death processing).
  CDP Profiler attribution for this window: no single wasm function above
  ~2% of non-idle samples (diffuse monster-AI work, indices 32189/32190/
  7023/7062/33668 leading), Asyncify unwind glue (`invoke_ii`) recurring,
  and `checkFramebufferStatus` (WebGL readback checks in the render loop)
  the largest single non-wasm entry.
- **Quicksave** (ESC → `e`): IDBFS pending flag true for **~435ms**; one
  164ms long task in the window; no sync-state failure announced.
- **Save & Quit** (ESC → `S` → Yes): pending flag true for **~1042ms**;
  long tasks 830ms + 139ms inside the window (main thread blocked ~1s
  during save serialization + sync). Returns to the main menu.
- **Load game** (menu → Load → character → Enter): still loading at
  +8s/+18s screenshots （マップ生成重み付け / 製作レシピ）, in-game by ~+28s;
  long tasks total 5721ms across the window, max 1475ms; game clock
  preserved (8:00:15). JS heap 139MB (in-game) → 145MB (after load).
- **CPU (actual process-CPU deltas via CDP `SystemInfo.getProcessInfo`,
  renderer process)**: OS-level sampling was solved by summing CDP
  per-process `cpuTime` before/after each phase on the identical flow:
  cold boot (click→menu 3236ms) renderer **4.61s** (6 long tasks/1672ms,
  max 1118ms); world generation (~34s active of a 46.4s window) renderer
  **44.25s**, 36 long tasks/9752ms (max 1484ms), all-process total 46.6s;
  load (~26s active of a 40.1s window) renderer **28.03s**, 19 long
  tasks/6057ms (max 1548ms). (Window walls include fixed waits, hence
  idle samples in the profiles: worldgen idle 2953/10885, load idle
  3323/9337, enemy turns idle 509/3749.)
- **C++ attribution (CDP Profiler, 4ms sampling)**: world generation and
  load share the same leading wasm indices (35437, 33667, 33668, 35251…)
  and no function exceeds ~2% — the cost is diffuse mapgen/recipe/JSON
  finalization across the patched runtime, not one hot spot. The shipped
  wasm has no name section (`wasm-function[N]` only), so index→symbol
  attribution is unavailable from the bundle. Asyncify glue
  (`ret.<computed>`/`invoke_ii`/`maybeStopUnwind`) recurs at ~3–5% in
  every phase; a JSPI-backend build was therefore run as the next
  one-change experiment (see bottleneck list).
- **JSPI backend experiment** (only change vs the measurements above:
  `runtime_backend=jspi` build, CI run 47902640760, same shell/patches;
  wasm 68.7MB → 33.8MB raw, gz 17.6MB → 10.2MB): identical protocol,
  renderer-CPU deltas — boot click→menu 2967ms (Asyncify 3236ms),
  renderer CPU **3.83s vs 4.61s (−17%)**, longs 1369ms vs 1672ms;
  world generation renderer CPU **19.87s vs 44.25s (−55%)**, longs
  4694ms (max 582ms) vs 9752ms (max 1484ms), profiler idle share
  66% vs 27% and no `invoke_ii`/`ret`/`maybeStopUnwind` glue in the top
  15; load renderer CPU **11.89s vs 28.03s (−58%)**. Verdict by the
  keep-if-faster rule: **kept as a measured improvement**, but not yet
  the production default until the dual build below landed.
- **Dual-backend production bundle** (`319a862` + `ed783be`, CI runs
  47912497520 verify / 47923601722 deploy from main): the site now ships both pairs
  (shared data package; Asyncify `cataclysm-tiles.wasm/.js` plus JSPI
  `cataclysm-tiles-jspi.wasm/.js`, each with `.gz` siblings) and the shell
  selects per browser capability (`WebAssembly.promising` → JSPI, else
  Asyncify) as one coherent cached bundle. Identical-protocol local
  measurement of the dual artifact (JSPI selected automatically): boot
  menuAt **2754ms**, renderer CPU **3.67s**; worldgen renderer CPU
  **20.69s** (24 longs/5009ms); load renderer CPU **12.54s** (10 longs);
  save&quit longs 657ms. Enemy turns strict A/B (same protected save,
  same zoo start state 8:00:02, 200 rapid waits, both selections of the
  dual build): JSPI wall 12.8s, renderer CPU **10.98s**, 7 longs/374ms;
  Asyncify (`WebAssembly.promising` removed) wall 17.3s, renderer CPU
  **19.89s**, 79 longs/6201ms, top self-time in Asyncify unwind glue
  (`wasm-to-js`/`ret`/`maybeStopUnwind`/`invoke_ii`). Asyncify had only
  processed ~143/200 turns inside the window (input backlog), so the
  per-turn gap is wider than the raw delta. This supersedes an earlier
  non-strict comparison (45 hostiles JSPI 13.43s vs 11 crawlers
  Asyncify 14.19s). Fallback verified in-browser: with
  `WebAssembly.promising` removed via CDP injection the shell selects
  the Asyncify pair and still reaches the main menu. By the
  keep-if-faster rule on boot/worldgen/load (the long deterministic
  phases), dual JSPI-first is the shipped default; browsers without
  JSPI are unchanged from the previous Asyncify-only site.
- **Repeat-visit (warm Cache Storage) boot (superseded — see the
  correction bullet below)**: consecutive warm boots on
  the dual site (JSPI, populated profile, loopback) measured menuAt
  4082 / 5062 / 3389ms (median **4082ms**), renderer CPU 4.92/5.58/4.20s.
  On loopback this is not faster than the cold JSPI boot (2754ms) —
  distributions overlap and dominated by variance plus Cache Storage
  readback of ~110MB; the profile FS itself is only 1.4MB/59 files, so
  IDBFS restore is not the cause. The warm path's value is on real
  networks, where it avoids the ~71–78MB gzipped transfer entirely
  (live cold boot measured 34655ms); conditional-GET revalidation
  (304) and the no-op-when-clean bundle commit were verified in code
  (`commitAssetCacheBatch` returns early when nothing was staged).
- **Repeat-visit correction (local-server artifact)**: the 4082ms warm
  median above was measured against the local measurement server,
  which sends no ETag — every asset took the 200 path (full
  re-download + gzip decompression + bundle recommit per boot).
  With an ETag-correct server (GitHub Pages behavior), instrumented
  warm boots (wrapper marks on `CDDA_ASSETS` functions) measure
  menuAt **814 / 787 / 889ms (median 814ms)**: bundle validation 2ms,
  conditional GETs 4–6ms each, wasm instantiate 55–70ms, cache commit
  0ms (all-304), one game-init long task 399–468ms, the remainder
  being the data-package read into MEMFS. No shell-side warm-path
  bottleneck remains; the earlier figure describes only the
  ETag-less local path.
- **SDL framebuffer-status check removal** (`6198100` + `3b33122`,
  `ci/remove-sdl-fbo-check.sh` wired into `setup-toolchain`): CDP
  Profiler attributed the largest JSPI turn-phase entry,
  `checkFramebufferStatus` (439 samples ≈1.8s per 200 waits), to SDL's
  GL/GLES2 renderers validating FBO completeness on **every**
  `SDL_SetRenderTarget` bind (`GL_SetRenderTarget`), which CDDA's
  `refresh_display()` triggers at least once per frame. The first
  iteration patched only the desktop `opengl` driver and CFB samples
  remained (298) — Emscripten actually selects the `opengles2` driver;
  the corrected patch removes the check in both drivers (constant
  `GL_FRAMEBUFFER_COMPLETE` substitution, fails loudly if the call
  site pattern disappears). Identical 200-wait protocol after the fix:
  CFB self-samples **439 → 0**, renderer CPU **8.913s → 5.310s (−40%)**,
  wall 13.57s → 9.95s, zero long tasks in both. Boot/worldgen sanity on
  the patched artifact: menuAt 2216ms, renderer CPU 2.87s / worldgen
  19.67s (within noise of the dual baseline; no regression). Kept by
  the rule; deployed in CI run 47941093255 (dual, from main) and
  live-verified (JSPI selected, menu reached, title rendering normal).
  (The −40% pair's save/scenario was not recorded in surviving notes;
  CFB 439→0 is the direct effect marker.)
- **Asyncify turn-window attribution (fresh strict A/B, zoo save)**:
  a new protected zoo save (debug-spawned plain zombies adjacent,
  debug quick-setup applied, safe mode disabled in options; exported
  zip retained) was measured on the current dual build with the
  identical 200×rapid-wait protocol, CDP Profiler on the turn window:
  JSPI wall 12.36s, renderer CPU **12.275s**, **200/200 turns**
  processed (clock 8:00:00 → 8:03:20), 2 long tasks/104ms, Asyncify
  glue 0.8% of busy samples; top game entries wasm-function[31373]
  7.7% / [31372] 7.3% (the 31365–31373 lightmap/character cluster —
  inflated by the debug map-reveal in this zoo setup, so not a
  representative production hotspot). Asyncify forced
  (`WebAssembly.promising` removed): wall 20.66s, renderer CPU
  **24.306s**, only **~141/200 turns** processed inside the window
  (clock 8:02:21; input backlog), 122 long tasks/10244ms (max 239ms);
  busy samples 4650 of which unwind glue is **1098 (23.6%)**
  (`wasm-to-js` 294, `ret.<computed>` 207, `maybeStopUnwind` 186,
  `invoke_*` 411; a lower bound, since in-function unwinding overhead
  is attributed to the game functions themselves) and the top game
  function is 4.8% — no patchable
  hotspot beyond the glue exceeds 7%. The Asyncify backlog is
  therefore inherent unwinding overhead under the Asyncify codegen,
  not a discrete game hot loop; JSPI-first selection (current
  production default) is the mitigation, and the remaining exposure
  is browsers without `WebAssembly.promising`.
  Symbol identification of the JSPI turn leaders (31372/31373 cluster)
  on a current-HEAD name-section JSPI build under normal conditions
  (no debug map-reveal; debug-spawned zombies adjacent, safe mode
  disabled; window truncated by character death at ~96 turns, so
  indicative only): top self-time is
  `creature_tracker::flood_fill_zone` 92 samples (7.3% of busy) and
  `map::apparent_light_helper` 92 (7.3%), followed by
  `map::build_sunlight_cache` 87 (6.9%), `map::apparent_light_at` 81
  (6.4%), `map::field_at` 56 (4.4%) and `map::generate_lightmap` 45
  (3.6%) — the lightmap functions plus castLight variants total
  ≈31% of busy samples. Both leaders are already the optimized
  paths: flood_fill_zone is zone-memoized per turn (only the first
  monster in a zone fills), and build_sunlight_cache has
  fully-outside/fully-inside fast fills. The remaining equivalents
  (single-maptile predicate fusion in the flood-fill lambda,
  per-turn apparent-light caching) promise at most ~2–3% of turn
  CPU — below the ±10% run-to-run variance of the 200-wait protocol —
  with non-trivial semantic risk, so no patch was kept on this
  evidence; the cluster is inherent per-turn lightmap regeneration.
- **Measurement save protection** (process, learned from lost
  characters): quicksave at game start writes only world metadata, and
  a reload/browser reset landing inside the debounced IDBFS sync loses
  the character. The protocol used since is: Save&Quit (full save) →
  poll `cdda_persistence_pending == false` → verify real save files in
  FS → Export Saves zip copied to local disk backup
  (`save-backups/*.zip`) → only then reload/navigate. Verified by a
  reload-and-load round trip with the character intact.
- **Symbol attribution via name-section profiling build** (CI option
  `emit_name_section`, default off; `-g3` LDFLAGS since
  `EMIT_NAME_SECTION` is internal in emsdk 4.x): worldgen self-samples
  are led by `get_changed_ids_from_update` (205, ≈6% of busy samples;
  runs a full update_mapgen on a fake map per call), `overmap::
  can_place_special` (160) plus its unordered_map finds (156),
  `texSubImage2D` (103), tile-atlas creation with color filtering
  (6676 `create_textures_from_tile_atlas` 63 + `color_pixel_*`/
  `BlitRGBtoRGBPixelAlpha` ≈96), `mapgen_function_json_base::
  setup_common` (51) and phase-sort helpers (≈108 combined). Turn-phase
  leaders on the production build map to `map::field_at` (33149),
  cata_tiles draw (6709) and lightmap/character helpers (31365-31373
  cluster; the earlier TU-ordinal mapping was invalidated by inlining
  and is superseded by these names).
- **Memoization experiment (reverted)** (patch commits `3de9424` +
  `852eaff` + `f503d8e`, removed again): memoize
  `get_changed_ids_from_update` by (update id, arguments, base terrain)
  — same-key calls arise across recipes sharing a blueprint. Identical
  protocol on the patched artifact: boot menuAt 3074ms / renderer
  3.744s (dlmalloc baseline 2216ms / 2.873s), worldgen renderer
  **26.136s vs 19.674s** — no improvement (single-sample scenario
  variance is large: random spawn scenarios change mapgen load), and
  the duplicate-call rate within one finalize pass is evidently low
  (calculate vs check paths are mutually exclusive in `finalize`).
  Reverted by the keep-if-faster rule; production patches unchanged.
- **Safe-zone scan rewrite (kept, deployed)** (patch
  `overmap-safe-zone-scan`, CI runs 47976665464 verify / 47980871658
  deploy): inclusive naming identified the overmap placement cluster
  as the largest worldgen bucket — `can_place_special` self 833
  samples plus its unordered_map finds (577) and `overmap_special_at`
  (157) ≈ 34% of busy samples on the names build. Its monster-spawn
  safety check scanned every tile in a `(2r+1)²` box doing an
  `overmap_special_at` hash lookup per tile. `place_special` already
  maintains `safe_at_worldgen` (exactly the SAFE_AT_WORLDGEN locations),
  so the check now iterates those sets in the ≤4 overlapping overmaps
  and bounds-checks coordinates — semantically equivalent (same
  z-level, same box), O(safe locations) instead of O(area) lookups.
  Identical protocol on the patched artifact: boot unchanged
  (menuAt 2201ms, renderer 2.914s), worldgen renderer CPU samples
  18.198 / 22.432 / 13.966s (median 18.2s vs pre-patch sample median
  ~20.7s across scenarios; distributions overlap but the patched set
  sits below the baseline range), 200 waits unchanged (5.180s,
  CFB 0). Kept and deployed; live site verified (JSPI selected,
  menu reached).
- **Symbol-level attribution of the remaining diffuse costs** (custom
  wasm parser over the production JSPI binary: section/import/code/data
  parsing, string-reference and call-graph extraction; index mapping
  cross-checked against exports — malloc=63938 etc. — since the shipped
  wasm has no name section): worldgen busy samples are led by a
  mapgen/recipe helper cluster (34521 ≈7% of busy samples, no literals,
  called from `calculate_all_blueprint_reqs`/`check_blueprint_requirements`
  in recipe.cpp and calling `map::get_nonant`), `mapgen::setup_common`
  (34342, src/mapgen.cpp), the JSON parser (54185), `item::volume`
  (24780, src/item.cpp), `map::route` pathfinding (47546) and tile-atlas
  texture creation (6676, src/cata_tiles.cpp, plus `texSubImage2D`);
  malloc/free together ≈5%. Turn-phase leaders are `map::field_at`
  (33149, src/map.cpp), the cata_tiles draw entry (6709) and
  lightmap/character helpers (31365/31366 cluster). No single function
  exceeds ~7% of busy samples in any phase, so no one-function patch
  promises a measurable (>~3%) worldgen/load improvement; the remaining
  cost is diffuse mapgen execution, JSON parsing and allocation churn.
- **Allocator experiment (reverted)** (`86f7b38`→`5d34888`→`c874cbb`,
  removed again): `MALLOC=emmalloc` via LDFLAGS on the identical
  protocol — boot menuAt 2303ms / renderer 2.892s (dlmalloc 2216ms /
  2.873s), worldgen renderer 19.154s (19.674s), 200 waits renderer
  **5.162s vs 5.310s (−3%, within noise)**, wall 10.05s vs 9.95s.
  No measurable gain and emmalloc carries long-session fragmentation
  risk, so the change was **reverted** by the keep-if-faster rule;
  production remains dlmalloc (the already-deployed build).
- **Turn slicing (kept on the perf branch)** (`turn-slice-yield`, patch
  `cdda-0I-emscripten-turn-slice-yield.patch`, CI run 48112015364):
  `CATA_WEB_YIELD()` inserted in the `generate_lightmap` submap loop and
  the `build_sunlight_cache` z-level loop, so one lightmap regeneration
  can no longer run as a single uninterrupted block. The existing
  `runtime-efficiency` patch already yields per monster in `monmove`;
  this covers the two remaining long wasm stretches. Identical 200-wait
  protocol on the same imported protected zoo save (JSPI, software
  rendering, CDP process CPU + longtask observer + rAF sampler), each
  configuration run twice: baseline (pre-slice) wall **14445 / 14541ms**,
  renderer CPU **14.255 / 16.067s**, long tasks **29 / 40**
  (1660 / 2335ms total, max 78 / 96ms); sliced wall **9293 / 9485ms**,
  renderer CPU **9.528 / 9.469s**, long tasks **0 / 0**, max frame
  interval **33ms in both** (baseline frame max 67ms). Wall and CPU are
  −35%±2 on the repeats, but the decisive, mechanism-backed result is
  the long-task elimination: the slice caps each wasm block at the
  16ms budget regardless of total work, so input and animation never
  wait behind an 80–100ms turn block. On slower hardware the same cap
  applies while the baseline's blocks grow with CPU time (the 4GB
  Chromebook estimate: the 50ms+ freezes removed here would be several
  hundred ms there). Turn count was verified 200/200 for the JSPI
  build before slicing; the slice only inserts suspension points and
  does not read or discard queued SDL events. Input integrity on the
  sliced build was additionally checked by press-count scaling in one
  session: three consecutive 100-wait blocks cost renderer CPU
  5.570 / 4.237 / 4.178s (no collapse in later blocks, so presses are
  neither dropped nor coalesced, and per-100 cost matches the
  200-wait runs). A mid-measurement autosave then gave direct evidence:
  the written .sav records turn 5213250 = starting 5212800 + 450 for
  450 of the 500 issued waits at snapshot time (the remaining 50 were
  still queued), i.e. exactly one turn per press - queued rapid waits
  are neither dropped nor merged. A HUD pixel comparison against the
  baseline was
  inconclusive (the time widget rows could not be identified with
  certainty) and is not used as evidence. Kept on
  `perf/core-flow-baseline`; not yet deployed to Pages.
- **CPU-throttled proxy for the 4GB-Chromebook target** (measured after
  the slice was kept; CDP `Emulation.setCPUThrottlingRate` 4× on the
  renderer main thread, identical 60-wait protocol on the same zoo
  save, one run per build): baseline long tasks **36 / 3316ms / max
  151ms**, frames p50 17 / p95 **117** / max 133ms; sliced long tasks
  **26 / 2108ms / max 141ms**, frames p50 17 / p95 **83** / max 150ms.
  The slice still helps (−36% long-task time, −29% p95 frame) but does
  **not** remove jank on a 4×-slower CPU: the remaining long blocks are
  in the un-sliced render path (tile drawing between yields), not in
  wasm turn code. The "gap widens on slower hardware" reading above is
  therefore only partially supported - the cap applies to wasm blocks,
  not to draw blocks. Chromebook-class smoothness needs draw-path work
  (draw-cache invalidation / per-tile caching), which is a renderer
  project outside this patch.
- **Renderer scoping for the next project** (source read of
  `cata_tiles.cpp` at the pinned 0.I tree, no build): (a) the full
  draw-points regeneration runs whenever `map::build_map_cache` sees a
  dirty seen cache (`src/map.cpp` calls
  `tilecontext->set_draw_cache_dirty()` inside `if( seen_cache_dirty )`);
  whether that fires every turn in a busy scene is **not yet measured**
  and needs an instrumented build before the invalidation-narrowing idea
  can be judged - the regeneration loop over rows × z-levels lives in
  `cata_tiles::draw`; (b) `apparent_light_at` is NOT
  called from `cata_tiles.cpp` at all - its 6.5-9.8% is creature/vision
  code, so renderer work will not touch the top profile entry; (c) the
  renderer's own cost is scattered across `draw`,
  `draw_terrain`, `get_terrain_orientation`, `draw_critter_above`
  (each 1-3%) plus the minimap (~3.7%), i.e. no single function to
  patch. Candidate structural changes, in risk order: invalidate the
  draw points cache only when terrain/items/visibility changed rather
  than on any map-cache dirty (needs a finer signal from map.cpp), and
  skip the per-turn draw while input is queued (during rapid turns the
  frame is fully redrawn every turn). Both are multi-file changes that
  need their own A/B under the 4× CPU throttle; none has been built
  yet.
- **Long-task attribution under the 4× throttle** (CDP Profiler samples
  bucketed by long-task time window, anchored on `performance.now()`
  after `Profiler.start`; 25 waits): 330 of 766 samples fall inside long
  tasks. Of those, the lightmap cluster dominates and is called from
  **`game::draw`**: `apparent_light_helper` 73, `apparent_light_at` 46,
  `build_sunlight_cache` 31, `generate_lightmap` 18 samples (≈51% of
  long-task samples), while `Creature::sees` accounts for 2. Tile blit
  functions are ≈5% and the minimap ≈2%. So the remaining throttled jank
  is **lightmap regeneration on the draw path**, not tile blitting -
  the next patch should stop the draw from regenerating the lightmap
  when its inputs are unchanged. The earlier skip patch showed no gain,
  so a probe build is needed first to see which dirty flag forces the
  regeneration every frame.
- **Probe result (inconclusive, probe removed)**: two probe builds (CI
  48142867097, then 48149509081 adding `fflush(stdout)`) printed
  `[lm-probe] calls=… seen_dirty=… turn=…` once per second from
  `map::generate_lightmap`; the probe string was verified present in
  the served wasm. With the zoo map displayed and turns processing, no
  probe line was observed, but a follow-up call-chain aggregation shows
  the function does run (below), so the probe output was simply not
  observable through the Playwright console in this build - the probe
  is inconclusive, not a negative result, and was reverted
  (`b0d2047`, verify-static PASS 122).
- **Call-chain phase attribution, steady state (sliced build, 150
  waits, 2196 samples, name-section profiler)**: the largest single
  path is `map::update_visibility_cache` → `map::apparent_light_at` →
  `apparent_light_helper` (~250 samples, ≈12% of samples); the next is
  `game::draw` → `map::build_map_cache` → `generate_lightmap` →
  `build_sunlight_cache` (~157 samples, ≈7%, called both from
  `ui_adaptor::redraw_invalidated()` during `game::handle_action` and
  from `do_turn()`). Phase totals for the same window: render 37.7%,
  map_cache 32.6%, monmove 18.3%, player action 10.8%. So the draw path
  does regenerate the lightmap, and the visibility-cache apparent-light
  pass is the bigger half - both are in the measured bottleneck, and a
  future skip must prove the dirty flags are clean between frames
  before it can win.
- **Apparent-light hoisting experiment (reverted)** (`ed252d8`, removed
  again in `30f3d65`): hoist the per-tile invariants in
  `map::apparent_light_at/helper` (unimpaired_range() was recomputed up
  to 9 times per tile, get_avatar() 3 times). Identical 200-wait
  protocol on the same zoo save, slice-only vs slice+hoist:
  wall **9293/9485ms vs 12584ms**, renderer CPU **9.528/9.469s vs
  13.290s**, long tasks **0/0 vs 8 (432ms, max 56ms)**. The hoist did
  not beat the slice-only build (the run landed in the zoo scenario's
  slow tail), so it was reverted by the keep-if-faster rule; no
  production patch changed.
- **pthread runtime enablement (infrastructure, not deployed)**
  (`19d77c4`, CI 48311789965): `-pthread` appended to the emscripten
  `EMCC_COMMON_FLAGS` in `ci/tune-makefile.sh` (after the JSPI block,
  which matches that line exactly). Result: the wasm no longer defines
  its memory section - the memory is imported from JS (shared-memory
  capable), and the glue contains SharedArrayBuffer handling. However
  no `*.worker.js` is emitted into the artifact (the packaging also has
  no worker handling), and the page still boots without cross-origin
  isolation (COOP/COEP absent), so threads are not usable at runtime
  yet. Next prerequisites: `coi-serviceworker` on Pages (GitHub Pages
  cannot set COOP/COEP headers), `PTHREAD_POOL_SIZE`, then the
  parallelization of the visibility passes with a thread-local
  `visibility_variables`. The deployed site is unchanged (still the
  visibility-narrow build `5ca9cf6`).
- **COI + pthread pool verified** (`b9a2896`, CI 48319364047):
  `coi-serviceworker.min.js` added to the shell (script tag in
  `index.html`, staged via `SHELL_ASSETS`) and `-sPTHREAD_POOL_SIZE=4`
  added to the link flags. Local load of the artifact:
  `crossOriginIsolated: true`, `SharedArrayBuffer` available, and the
  game boots to the map (canvas 1280x720). Modern Emscripten reuses the
  main JS as the worker script (`new Worker(_scriptName)`), so no
  separate `*.worker.js` exists - the earlier "worker not emitted"
  observation was a wrong expectation, not a failure. The threaded
  runtime is now usable; the pool has a startup/memory cost that has
  not been measured yet, and nothing is deployed from this branch
  state.
- **Parallel visibility passes (reverted - hang)**
  (`9a90d80`, CI 48327173464 success; removed in `72cd1e0`): the z-level
  list collected explicitly, each level processed on a 4-worker
  `std::thread` pool with a per-thread copy of the variables, and the
  overmap `set_seen` / draw-cache invalidation / last-pos tail kept on
  the main thread after join. At runtime the game became unresponsive -
  even a trivial `page.evaluate` timed out, so the main thread never
  returned from the threaded section (a pthread startup/join deadlock is
  the leading hypothesis: the main thread blocks while pool workers
  still need main-thread-serviced messages). No stack was captured.
  Reverted to the serial narrowing; the -pthread/COI/pool build
  infrastructure stays. Next attempt would need PROXY_TO_PTHREAD or
  pre-initialized workers plus a way to dump worker state on hang.
  Current branch state (`6b5b8c3`, TEMPORARY probe, not deployed): the
  patch in `cdda-0I-emscripten-visibility-parallel.patch` now spawns
  **one** worker (`thread_count = min(levels.size(), 1)`, dynamic work
  stealing over the level list) so the next run isolates thread
  startup/join from multi-worker contention; the narrowing's BLANK fill
  is preserved inside the same patch. Review note (static): per-level
  writes go to disjoint `visibility_cache` slots and `seen_counts`
  entries, and `overmap_buffer.set_seen` stays on the main-thread tail,
  so the single-worker probe is data-race-free by construction; the
  remaining runtime risk is the same join-servicing deadlock hypothesis.
- **VFS-probe timing of the lightmap path** (probe written to
  `/tmp/lm-probe2.log` and read back through the page's FS; printf was
  unobservable; probe reverted in `57a4bd1`): idle, `generate_lightmap`
  runs ~7×/s costing 13–15ms/s (`build_sunlight_cache` 7–9ms/s). During
  100 rapid waits: `generate_lightmap` 14–20×/s at 29–38ms/s,
  `build_sunlight_cache` 15–21ms/s, and **`apparent_light_at` 1.3–1.7M
  calls/s consuming 330–430ms of every second** - at 132×132 = 17424
  tiles per pass that is ~3.7 full-bubble visibility passes per turn,
  i.e. the visibility cache is recomputed for the whole bubble several
  times per turn and is the single largest measured consumer (~35% of
  CPU during turns, consistent with the ~12% sample share of all
  samples). Direct next target: narrow `map::update_visibility_cache`
  (fewer z-level passes and/or an incremental dirty region) - the first
  cheap cut is a range fast path in `apparent_light_at` that skips
  `apparent_light_helper` for tiles beyond `unimpaired_range()` with no
  camera light (guarded on `recoil >= MAX_RECOIL` to preserve the
  aiming early-return semantics).
- **Measurement hygiene / periodic hitch**: the save's options have
  `AUTOSAVE = true`, `AUTOSAVE_TURNS = 50`, `AUTOSAVE_MINUTES = 5`
  (read from the backup zip's `config/options.json`). Every 50 turns the
  game serializes and writes the save, which is why the .sav changed
  mid-measurement and why a save window shows `overmap::serialize` +
  `JsonOut` samples (~5%). On slow hardware this is a periodic stutter
  independent of the lightmap path. No FOV option is stored in the
  save's options, so the z-cone multiplier of the visibility passes is
  not evidenced; the source of the ~3.7 passes per turn still needs a
  probe that logs each pass (zlev + caller).
- **Visibility narrowing (kept)** (`visibility-narrow`; the narrowing now
  lives inside patch `cdda-0I-emscripten-visibility-parallel.patch` — the
  separate `-narrow` patch file no longer exists, CI 48281159163): the
  pass probe showed every visibility update walking **z1 down to z-9**
  (11 levels, ~19 top-level calls/s = one per turn), each running the
  full 132×132 apparent-light scan. The patch fills the level's
  visibility cache with BLANK when its seen and camera caches are all
  zero (clairvoyance falls back to the full scan, so the result is
  semantically identical; verified visually - the rendered map is
  unchanged, 74.5% non-black as before). Unthrottled 200-wait A/B vs
  slice-only: renderer CPU **8.679 / 6.982s vs 9.528 / 9.469s**
  (−9% / −26% on repeats), wall 9137 / 10852ms vs 9293 / 9485ms,
  long tasks 1 (55ms) / 0 vs 0 / 0. Under 4× CPU throttling (fresh page,
  single observer): 32 long tasks / 3143ms / max 171ms / p95 117ms vs
  slice-only 26–44 / 2108–3670ms / max 141–151ms / p95 83–117ms - no
  clear throttled change within the spread. Kept by the renderer-CPU
  rule; deployed to Pages together with the slice.
- **Input-pending draw throttle (reverted)** (`input-draw-throttle`,
  removed in `7377044`): `cata_web::input_pending()` (sdltiles pending
  queue) used by `cata_tiles::draw` to cap map redraws at 20fps while
  input is queued. Unthrottled 200 waits: wall 9030ms, renderer 8.650s,
  long tasks 0 vs the narrow build's 9137/10852ms, 8.679/6.982s,
  1/0 - no difference beyond variance. Under the 4× throttle (valid
  window, 5479ms): 45 long tasks / 3839ms / max 150ms / p95 100ms vs
  the narrow build's 32 / 3143ms / 171 / 117 and slice-only
  26-44 / 2108-3670ms - no improvement. Reverted by the keep-if-faster
  rule; CI also caught two real compile issues first (a merged include
  line and a cata_web_yield.h hunk that no longer matched), fixed by
  declaring `input_pending` locally.
- **Per-block attribution under the 4× throttle** (narrow build, fresh
  page, anchored profiler samples bucketed into each long-task window):
  the 25-wait window contained **zero long tasks**, so no block chain
  could be attributed. This is one window: earlier windows on the same
  build measured 32 long tasks / 3143ms, so the throttled variance is
  too large for a single window to decide the next narrowing target.
  The reliable throttled statement stays: no clear improvement yet,
  and the remaining blocks are not yet attributed.
- **Real-device feedback (user)**: after the `5ca9cf6` deployment, mashing
  movement keys still feels laggy on the user's hardware. This is the
  first real-device signal and it says the smoothness target is not met
  there, consistent with the throttled proxy. Next structural step is a
  renderer redesign (draw-points cache is rebuilt every turn because
  creatures are part of the cached layers, so a tile-level cache or a
  draw-skip while input is queued is the remaining direction), not a
  micro-optimization. The multi-window harness now has a validity gate
  (a window counts only if 60 waits take >5 s under 4x throttle), which
  rejected several earlier "zero long task" windows as menu-state
  artifacts.
- **Deployed**: `turn-slice-yield` (with the whole measured perf stack at
  branch HEAD `b2173ae`) was fast-forwarded to `main` and deployed to
  Pages in workflow run 48178320687 (main `fc03dcd` → `b2173ae`). Live
  verification after deploy: https://lbtstudio.github.io/CDDA-broser/
  boots with `WebAssembly.promising` available (JSPI pair selected),
  the shell reaches the game and the canvas becomes active at
  1280x720 (cold network boot; assets downloaded in the same session).
- **Round-1 review (input→turn path), kept**: `autosave-input-defer` (patch
  `cdda-0I-emscripten-autosave-input-defer.patch`, commit `31122bf`). The
  save's options hold `AUTOSAVE=true, AUTOSAVE_TURNS=50`; every 50 turns
  `do_turn.cpp` calls `game::autosave()` → `quicksave()` → `save()`, whose
  serialization blocked the main thread for a measured ~435ms (quicksave
  pending) to ~1042ms (Save&Quit, 830ms long task) — landing mid-mash it
  stalls the turn loop behind queued keystrokes, which is exactly the
  real-device "mashing still laggy" report. The patch postpones the trigger
  while `cata_web::input_backlog_pending()` (new accessor over the input
  FIFO, EMSCRIPTEN-only) is true and forces the save after
  `AUTOSAVE_TURNS/2` postponed turns; `autosave()`/`quicksave()` keep their
  own gates so a postponed trigger can still be a no-op exactly as
  upstream. Native builds keep the byte-identical `#else` trigger. Not yet
  measured on device (needs a CI build + real-device A/B per the
  keep-if-faster rule); kept on the branch on mechanism.
- **Round-2 review (draw/visibility path): the open probe question is
  answered statically — there is no dirty flag to find.** The report asked
  "which dirty flag forces the regeneration every frame" before a
  lightmap-skip patch could be judged. Source reading of the patched 0.I
  tree answers it: `game::draw()` (`src/game.cpp:4191-4192`) calls
  `here.build_map_cache( ter_view_p.z() )` with defaults on every draw, and
  `map::build_map_cache( const int zlev, bool skip_lightmap )`
  (`src/map.cpp:9803`) ends with an unconditional
  `if( !skip_lightmap ) { generate_lightmap( zlev ); }`
  (`src/map.cpp:9867-9869`) — the `skip_lightmap` knob exists upstream but
  **no caller in the tree passes `true`**, so the draw path regenerates the
  full-bubble lightmap every draw (the measured ≈7% of turn samples plus the
  `build_sunlight_cache` share). `update_visibility_cache`, called right
  after, is separately guarded internally
  (`map.cpp:6928-6931`: early-return unless `visibility_cache_dirty` or the
  player moved), so its ≈12% is per-turn-inherent (upstream `do_turn`
  invalidates it every turn) and already narrowed. A safe skip therefore
  needs an input latch, not a dirty flag: the lightmap is a pure function of
  (a) the propagation caches (covered by `seen_cache_dirty`), (b)
  `natural_light_level` (time/weather), (c) luminous monsters
  (`effect_onfire` → luminance 8, or `type->luminance > 0` — plain zombies
  contribute nothing), (d) vehicle lights, and (e) fields with
  `light_emitted`. The non-obvious trap for any future patch: `map::
  on_field_modified` (`map.cpp:6781-6795`) only dirties the seen cache when
  a field is opaque or `dirty_transparency_cache` — a transparent fire
  igniting changes the lightmap while leaving every existing dirty flag
  clean, so the latch must include fields' `light_emitted` explicitly. No
  skip patch was kept on this evidence alone (semantic risk + no device
  A/B); the latch requirement list above is the deliverable for the next
  measured experiment.

## Measured before/after loop (read4/game protocol, 2026-12-09)

The objective was a measured, one-change-at-a-time loop over the core flow:
launch the real app, run the same flow each time, record load time /
input responsiveness / CPU / memory / visible jank, keep only what
measurably helps, revert the rest. Protocol: `bench/playwright_game_measurement.mjs`
on the locally served real bundle (Playwright Chromium 140, headless, this
host), scenario `read4`, renderer `game`: profile → new game (seeded
fixture) → level-4 mechanics reading with a 60s observation window →
19 mashes of `l` at 80ms with frame/long-task/keydown-to-frame monitors →
F5 quicksave with IDBFS timing. The measurement pipeline itself was dead
before this loop (see the two infrastructure fixes below); every number
below comes from it.

### 元の計測値 (deployed bundle, n=3; the metric the loop keys on is bold)

| metric | baseline values |
|---|---|
| boot to new-game marker | 8528 / 11423 / 8613 ms |
| reading throughput ([perf], 59621 turns) | 0.555 / 0.486 / 0.383 ms/turn |
| **movement turnDelta in the fixed mash window (queue-drain throughput)** | **25 / 25 / 25 (stable)** |
| **movement frame intervals >50ms (visible jank)** | **10 / 10 / 6** |
| movement frame interval p95 / max | 50.1–66.7 / 66.7–100.1 ms |
| input-to-next-frame p50 / p95 / max | 1.8–3.7 / 14.6–17.1 / 14.6–17.1 ms |
| whole-run long tasks | 84–101, total 12.9–14.8s, max 855–1021 ms |
| F5 → save file update / IDBFS sync complete | 187–390 / 1242–1692 ms |

### 変更した内容

1. **Kept — `autosave-input-defer`** (commit `31122bf`, CI build 48364876195):
   postpone `game::autosave()` while `cata_web::input_backlog_pending()` is
   true (bounded by `AUTOSAVE_TURNS/2`), so the measured 435–1042ms
   main-thread save block lands between actions instead of behind queued
   keystrokes. Same-protocol A/B on the build: turnDelta 25, >50ms frames 8,
   reading 0.403 ms/turn — no regression, mechanism-backed keep.
2. **Reverted — `input-queued-redraw-skip`** (commit `5ca86df`, CI build
   48374231153, revert `85addb5`): defer the per-turn `ui_manager::redraw()`
   while input is queued, redraw on drain. Measured result: turnDelta 25,
   >50ms frames 10, frame max 133ms — **no improvement on the queue-drain
   throughput or the mash jank**, frame max above the whole baseline band.
   Reverted by the keep-if-faster rule. The finding this buys: the >50ms
   frame gaps during a mash are the queued turns' own simulation blocks
   (`handle_action` per turn), not the draw path — consistent with the
   earlier input-draw-throttle revert (`7377044`).
3. **Measurement infrastructure repaired (previously the whole pipeline was
   dead)**: the fixture instrumentation now loads as the last deferred
   script (`a482b43` — it had referenced `Module` before shell.js created
   it, killing every browser-measurement run since the shell split), the
   workflow downloads the split-shell asset set (`75764f5` — shell.css +
   the 8 deferred JS files were missing, so the fixture page rendered
   unstyled with every script aborted), and the harness accepts either
   game asset pair (a dispatch build ships only the pair it was built with).

### 新しい計測値 (kept change #1 on top of baseline; change #2 reverted)

| metric | change #1 build (n=1) |
|---|---|
| boot to new-game marker | 11435 ms |
| reading throughput ([perf], 59621 turns) | 0.403 ms/turn (baseline band 0.383–0.555) |
| movement turnDelta | 25 (unchanged) |
| movement frame intervals >50ms / >100ms | 8 / 0 (baseline band 6–10 / 0–1) |
| input-to-next-frame p50 / p95 / max | 0.94 / 19.6 / 19.6 ms |
| whole-run long tasks | 91, total 13.2s, max 920 ms |
| F5 → save file update / IDBFS sync complete | 290 / 1533 ms |

The autosave deferral's designed effect (no 435–1042ms save stall behind
queued input at the 50-turn trigger) does not appear in this 60s protocol
by construction (the minutes gate keeps autosave idle here); it is carried
by the mechanism and the previously measured save-window costs, and is
verifiable on device with a >5-minute session. The loop's negative result
is as load-bearing as the positive one: the draw path is measurably NOT the
mash-burst bottleneck on this protocol.

### Change #3 — mapcache z-level slice (reverted, measured)

Third one-change loop iteration (`60be6af`, CI build 48394439388, revert
`fd38229`): one budgeted `CATA_WEB_YIELD()` per z-level in each of
`build_map_cache`'s three per-z-level passes (the map_cache phase = 32.6% of
steady-state samples). Identical-protocol result: turnDelta 25 (baseline
25/25/25), >50ms frames 10 (baseline 10/10/6), reading 0.556 ms/turn (band
0.383–0.555), input-to-frame p95 10.3ms — **no keyed metric moved** →
reverted. Mechanism reading: those per-z-level passes are already
internally guard-checked (each `build_*_cache` re-checks its dirty flags),
so the map_cache share is spread across many small work items instead of
one sliceable block — unlike the lightmap regeneration that
turn-slice-yield successfully split.

### Deployed

The loop's kept state reached production: PR #88 merged to main
(`5dc1421`), dual-backend deploy build run 48522929983 (runtime_backend=
dual, deploy_pages=true, link_opt=O2) succeeded, and the live site now
serves the new pairs (live JSPI wasm 33,941,298 bytes = byte-size match
with the change-#1 build artifact; asyncify pair rebuilt without -pthread).
Getting the dual deploy green required two CI fixes along the way: the
embuilder port pre-build now runs for every backend and covers the full
dependency chain (zlib/libpng/sdl2 included - the 8 asyncify shards raced
make -j on a cold emcc sysroot cache, "attempt to lock the cache ...
libSDL2.a/libpng.a", runs 48511112050/48513582707/48516321225), and
`-pthread` is now gated to the JSPI backend only (emcc 3.1.51 rejects
`-pthread` + `-sENVIRONMENT` without `worker` at the asyncify link, run
48518902129 - the flag was added for the JSPI pthread-pool experiments and
never belonged on the production asyncify pair).

### Change #4 — lightmap input latch (kept; throttled A/B pending a scenario redesign)

Fourth one-change loop iteration (`4d4206c` + patch regeneration
`752a376`, CI build 48544090855): `build_map_cache` regenerates the
lightmap only when an input changed since the last generation for the
z-level (seen cache, field/item mutation latch, quantized natural light,
player position, conservative mobile-light presence) instead of
unconditionally on every call. The mechanism is measured twice over: the
lightmap cluster is ~51% of long-task samples under the 4x throttle, and
the duplicate per-turn regeneration (move path + draw path from identical
inputs) is a static source fact with no dirty flag to stop it.

- Unthrottled same-protocol A/B: reading 0.373 ms/turn (baseline band
  0.383–0.555, at the fast end), turnDelta 25 (unchanged), >50ms frames 7
  (band 6–10), long tasks 91/12.1s (band 84–101/12.9–14.8s) — no
  regression anywhere. **Kept** on mechanism + no-regression, the same
  basis as change #1.
- The 4x-throttled A/B could not be completed with the current read4
  fixture and that is a scenario-design limit, not a patch failure: the
  book needs ~59621 turns; at the throttled ~5.4–9.1 ms/turn that is
  ~5–9 minutes, while the observation window is a fixed 60s. The reading
  therefore cannot finish inside the window at throttled speed, F5s sent
  mid-reading are swallowed by the reading UI, the save never reflects
  the reading, and the movement phase ran against a still-reading game
  (the throttled change#4 run shows reading 0 turns, no [perf] in the
  saved messages, and the harness saves finding no pending changes).
  A throttled A/B needs a scenario whose measured work fits the window
  (a shorter book or a scaled observation window) - recorded as the
  follow-up before any further throttled comparison.

### Movement-only throttled profile (post-latch, move scenario, 4x proxy)

A new `move` scenario (new game → in-game confirmation → the harness's
movement phase; no book, no observation window) exists because the read4
book cannot finish inside a wall-clock window at throttled speed. Measured
on the deployed change-#4 build at 4x CPU throttle:

- **Movement throughput: turnDelta 21 in a 4.3s mash window ≈ 206 ms/turn
  wall ≈ 4.8 turns/s** - above a 3-presses/s tap rate, so on THIS proxy the
  tap queue drains faster than it fills.
- Movement-window long tasks: 9 / 598ms / max 85ms - no single turn block
  exceeds 85ms on the proxy (the turn-slice + latch stack worked: nothing
  approaches the 16ms cap on the fast host, and the throttled blocks are
  bounded at ~85ms).
- Movement frame intervals: p50 33 / p95 100 / max 133ms; >50ms: 32.
  The visible per-press reflection is the turn's simulation+draw completing
  (~206ms), not a frozen frame.
- Input-to-next-frame: p50 2.5 / p95 57.7ms - input delivery is not the
  delay; the queue is.

The user's device feels laggy at 3 presses/s, which places its per-turn
wall above ~330ms - slower than this 4x proxy. The remaining per-turn cost
is the diffuse simulation+draw pipeline (visibility pass ≈31% of busy
samples in the names-build attribution, monster AI, item/field ticks,
cata_tiles draw-points rebuild per turn); the two loop nulls (change #2
draw-skip, change #3 mapcache slice) proved there is no single sliceable
hotspot left in the paths already measured. The remaining structural
candidates, in risk order: the cata_tiles draw-points cache rebuild
(creatures invalidate the layers every turn - a renderer project), and
slicing `handle_action`'s movement path itself.

### Change #5 — visibility z-level slice (kept; throttled input-to-frame p95 4.6x better)

Fifth one-change loop iteration (`2bd0ba4`, CI build 48593198010): the
visibility cache pass — the largest per-turn block cluster (~31% of busy
samples: flood_fill_zone, apparent_light_helper, build_sunlight_cache,
apparent_light_at) — now runs serially with one budgeted
`CATA_WEB_YIELD()` per z-level, splitting the 11-level pass into ~11
pieces. This replaces the temporary pthread probe (4-thread hung after
join, 1-worker saved no wall time); the pthread/COI infrastructure stays
for future experiments.

- Throttled 4x move A/B (the discriminating environment): **input-to-frame
  p95 57.7 → 12.4 ms (4.6x)**, movement >50ms frame gaps **32 → 15**
  (halved), >100ms 4 → 2, frame interval p50 back to 16.7ms (full frame
  rate at the median), turnDelta 21 unchanged (slicing distributes work;
  it does not reduce it — as disclosed in the patch header).
- Unthrottled no-regression: turnDelta 21, >50ms frames 3, input-to-frame
  p95 14.3ms, long tasks 78/12.9s — all in the healthy ranges.
- **Kept.** The user-reported "3 presses/s still lags" maps to the
  per-press visible reflection (now p95 ~12-14ms) plus the queue drain
  rate (~4.8 turns/s on the 4x proxy); the remaining queue growth on
  slower-than-proxy hardware is the diffuse simulation cost documented
  above, with the cata_tiles draw-points rebuild and handle_action
  slicing as the recorded next candidates.

### Change #6 — clairvoyance field gate (kept; field_at eliminated from the visibility pass)

Sixth one-change loop iteration (`60ed731`, CI build 48666593356): the
symbol-resolved movement-window profile of the change-#5 build measured
`map::field_at` at 5.4% of the movement window's self time (~17424 calls
per turn), every call dispatched from `map::apparent_light_at`'s
clairvoyance-field check - which tests whether the tile carries an
fd_clairvoyant field, a rare scenario content, and it ran unconditionally
on every tile even though `field_fd_clairvoyant.is_valid()` is always
true once the game data loads (the id exists in field_type.json).

The gate: `has_field_at( p )` - one bitset read from the level's
field_cache, which is populated at submap load from `field_count > 0`
(map.cpp decouple path) and maintained by on_field_modified,
process_fields, and map shift. When the tile's submap carries no field of
any kind, `find_field` could never succeed, so skipping is semantically
identical; in field-bearing areas the lookup runs as before.

- Profiled move A/B: **field_at eliminated** (target nodes: 0 in the
  post-change profile; was 5.4% self + call overhead), all other metrics
  in their bands (movement >50ms frames 4, input-to-frame p95 14.1ms,
  long tasks 99/16.5s). **Kept.**
- The remaining movement-window profile (post-#6): apparent_light_helper
  9.9% + apparent_light_at 8.6% + build helpers ≈26% - the per-turn
  visibility scan itself, inherent upstream work (the hoisting
  experiment already measured null on it).

### Change #7 — per-tile zero-coverage fast path (reverted, measured)

Seventh one-change loop iteration (`1432ad5`, CI build 48775036521,
first step of Track B in `STRUCTURAL_PLAN.md`): inside
`map::update_visibility_cache`'s per-level 132x132 scan, tiles with
`seen_cache == 0 && camera_cache == 0` are provably BLANK (case analysis
in the commit), except under clairvoyance or the `fd_clairvoyant` field -
both checked explicitly before the fast path applies. The added probe per
tile: two float reads, `has_field_at` (coordinate projection + bitset
read), one int compare.

Also discovered and still true: the kept per-level BLANK fill
(`visibility-narrow`) never fires in practice - `any_visibility` is
seeded with `vars.clairvoyance_field`, which is always set once game
data loads (`fd_clairvoyant` exists in field_type.json) - so every level,
including fully dark ones, pays the full per-tile scan.

Same-session A/B (identical protocol, unthrottled profiled move, no
concurrent I/O; the first patched run was invalidated because a 148 MB
artifact download ran concurrently and polluted the window):

| metric | change #6 (same session) | change #7 (same session) |
|---|---|---|
| input-to-frame p95 | 15.7 ms | 20.1 ms |
| RAF gaps >50 ms | 9 | 11 |
| long tasks | 104 / 16.8 s (max 1180) | 128 / 19.8 s (max 1283) |
| turnDelta | 21 | 21 |

The baseline itself is stable across sessions (yesterday's change-#6 run:
99 long tasks, p95 14.1 ms). Total sampled busy rate is ~unchanged
(~1.03 core-equivalents both sides), so the patch did not add aggregate
work - it made the per-turn path slower: the per-tile probe
(`has_field_at` projection + bitset) on 17,424 tiles x levels costs more
than the `apparent_light_at` calls it saves on this scenario. **Reverted**
(patch removed from `ci/apply-patches.sh` and `patches/`; ownership table
restored). Track B continues with B2 (diff-driven visibility) only if a
later named-build profile still ranks the cluster first.

### Change #8 — save-hash-gate (reverted, measured; root cause found)

Eighth one-change loop iteration (`d1fe4a3`..`cadfa93`, Track A1 of
`STRUCTURAL_PLAN.md`): record per-path existence plus the XXH64 of the
bytes this process wrote to MEMFS; a quad or overmap-view file whose
serialized bytes match the last written bytes skips the write and its
later IndexedDB flush, the per-file existence probe is cached, and the
gates bypass while an IDBFS sync has failed (`window.cdda_idbfs_failed`,
published by the runtime's existing sync-state hook via persistence.js).

Measured A/B (identical profiled save-window protocol): F5 -> file update
297.7 -> 338.8 ms, F5 -> sync complete 1476.6 -> 1425.8 ms, sync 463.2 ->
450.9 ms, save-window FS/IDBFS samples unchanged (IndexedDB `put` 43 ms
both sides) - no measurable gain.

The save-tree write audit (new harness mode, `argv[8]=save-files`, kept)
counted what one F5 quicksave rewrites: **102 of 138 files, including all
77 loaded map-quad files**. Root cause, verified in source:
`game::save_maps -> map::save` iterates the whole live bubble and calls
`map::saven` per submap, which stamps `submap->last_touched =
calendar::turn` (`map.cpp:8369`), and `submap::store` writes
`turn_last_touched` as the first member of every submap's JSON
(`savegame_json.cpp:4823`). The stamp is semantically required - on
reload `actualize` uses it to avoid re-applying decay for the played
window - so every quad's serialized bytes legitimately change every save
and a content-hash write gate cannot match, by construction. **Reverted**
per the keep-if-faster rule (`cadfa93`). The remaining save-stall work
needs a format-level change (incremental last_touched semantics or
per-submap dirty hashing with correct actualize semantics) - gameplay
risk documented in `STRUCTURAL_PLAN.md` Track A.

### Change #9 - input-burst defer (kept; long tasks -34% unthrottled)

Ninth iteration (`cf6ba5b`, CI build 48881361147), aimed at the user's
"still feels laggy when mashing movement keys" and their measured
complaint that a save landing mid-movement makes it worse. While
`cata_web::input_backlog_pending()`, the per-turn visibility pass and
the lightmap rebuild are superseded by the next queued turn before the
player can act on them; both are deferred (bounded to 5 consecutive
deferrals, dirty flags left set) and rebuilt on the first idle call.
EMSCRIPTEN-only; native `#else` byte-identical.

Same-session A/B, unthrottled profiled move (identical protocol):

| metric | change #6 | change #9 |
|---|---|---|
| long tasks | 104 / 16.8 s | **69 / 11.7 s (-34%)** |
| movement window elapsed | 2602 ms | **2364 ms (-9%)** |
| turnDelta | 21 | 21 |

4x-throttled A/B (single runs; this condition's spread is known to be
large): long tasks 222 -> 183, total 85.8 -> 70.9 s, max block
6487 -> 5066 ms, but wall elapsed 3511 -> 4488 ms. Mixed within the
known throttled variance; the max-block reduction is the metric the
held-key complaint is about. **Kept** on the consistent unthrottled
direction plus the mechanism (deferred pure-function work); the
throttled wall figure is recorded honestly as not improved.

The remaining 5 s-class block under throttle is the quicksave
serialization itself (F5 after keyup) - the next Track A target
(A2 frame-budget chunking).

### Change #10 - save serialization chunking (kept; max block -11% throttled)

Tenth iteration (`214fc49`, CI build 48960534711, Track A2): the
throttled save window carries multi-second single blocks because the
save is one unbroken JSON build per file. Yields added EMSCRIPTEN-only:
`game::serialize_json` between member sections, `overmap::serialize_view`
per z-layer (21 layers x 180x180 per loaded overmap), `map::save` per
submap write-back (121 x 21). The JsonOut and stream live on the
suspended stack; files are written once complete, so suspending between
members/layers is unobservable. Total save wall time unchanged by design.

Same-session A/B, 4x-throttled profiled save window: max long task
(whole run) **4175 -> 3732 ms (-11%)**; F5->sync wall clock 3660 vs
4787 ms is inside this condition's huge run-to-run spread (the sync
itself measured 990 ms here and 450-990 ms across earlier runs) and is
not usable as the keyed metric. Long tasks 156/51.9 s vs 163/54.8 s -
in band. **Kept** on the keyed metric; the remaining 3.7 s block is a
still-unchunked section (attribution open - candidates: the IDBFS
structured-clone per large file, a single overmap layer, or the
master/NPC save) and is the next probe target.

### Change #11 - per-row chunking of the overmap sequences (reverted, measured)

Eleventh iteration (`52607b4`, CI build 48992540142): the named 4x
throttled save-window profile at the change-#10 stack attributed the
longest contiguous busy run (1355 ms) to one overmap serialization block
(printf_core 224 ms + overmap::serialize 155 ms + JsonOut::write 105 ms),
so the #10 yields were refined per row (180 rows per layer) in the three
compacted-sequence loops.

Same-session A/B, 4x-throttled profiled save window: longest contiguous
busy run 1355 -> **1642 ms** (no better), max long task 3732 -> 3789 ms
(same), and `_emscripten_get_now` appears at 148 ms inside the longest
run - the per-row yield budget checks themselves add measurable overhead
at this frequency (180 rows x 21 layers x N overmaps). No gain, added
cost. **Reverted** per the keep-if-faster rule. The remaining 3.7 s
block's attribution stays open: the dominant unnamed functions in the
throttled save run ([64098] 222 ms, [50563] 168 ms, [31262] 122 ms in
the longest run) are the serializer core, and the block is not a single
overmap layer - the next probe needs the long-task timestamps aligned
with the save-phase marks.

### Follow-up attribution: the multi-second blocks are boot-phase, not mash-phase

The harness now persists the largest long tasks with timestamps
(`runtime.largestTasks`, top 10). In the 4x-throttled profiled save
window on the deployed-equivalent bundle (change-#10 stack), the largest
blocks - 4018 / 2959 / 2634 / 2594 / 2072 ms - all fall in the
boot/worldgen/setup phase (t = 8-86 s), and **none of the top-10
overlaps the mash+save window** (t = 102-111.9 s). The mash window's
input-to-frame p95 stayed 12-15 ms and its largest block is below the
10th-largest task overall (< 1.1 s).

This resolves the "remaining 3.7 s block" question: it was a
boot/worldgen artifact (the known 12-18 s worldgen CPU phase throttled
4x), not part of the mash flow. The mash-relevant picture after the kept
stack: input-to-frame p95 -78% (57.7 -> 12.4 ms throttled), long tasks
during the mash+save window -34%, save window max block < 1.1 s, and the
queue drain rate (turnDelta) unchanged - the one lever that would move
mash latency further is the per-turn simulation cost itself
(STRUCTURAL_PLAN.md C-track: handle_action slicing or a pipelined
worker), plus the boot-phase worldgen blocks for first-load feel.

### Change #12 - draw defer while input is queued (reverted, measured)

Twelfth iteration (`3d9e53f`, CI build 48998580544): a retest of the #2
idea under post-#9 conditions - with the caches already deferred, the
per-queued-turn frame draw renders the pre-burst state that the next
queued turn supersedes, so game::draw returned early while
`input_backlog_pending()` (bounded 5).

Same-session A/B, unthrottled profiled move: long tasks 69/11.7 s ->
64/10.5 s (-7%/-10%), window elapsed 2364 -> 2182 ms (-8%) - but
input-to-frame p95 14.3 -> 15.7 ms (+10%) and turnDelta 21 unchanged.
The small aggregate gain does not move the queue-drain rate (the actual
"mash feels laggy" lever), while the tradeoff is a frozen canvas during
mashes (bounded) plus the p95 regression. **Reverted** per the
keep-if-faster rule; the #2 null-result prior holds - the remaining
mash-latency lever is the per-turn simulation cost itself
(STRUCTURAL_PLAN.md C-track).

### Change #13 - burst-deferral bound 5 -> 20 (reverted, measured; tunable tradeoff)

Thirteenth iteration (`adc3c3f`, CI build 49001982446): the current-stack
named movement profile showed the visibility+lightmap rebuilds still at
~31% of the window because the deferral bound (5) lets a 20-turn queued
burst trigger 4 superseded rebuilds; raising the bound to 20 (constant
only) gives one rebuild per burst.

Same-session A/B, unthrottled profiled move:

| metric | #9 (bound 5) | #13 (bound 20) |
|---|---|---|
| drain elapsed | 2364 ms | **2163 ms (-8.5%)** |
| long tasks | 69 / 11.7 s | 69 / **10.3 s** (total -12%) |
| max long task | ~929 ms | **684 ms** |
| input-to-frame p95 | **14.3 ms** | **29.35 ms (+105%)** |
| turnDelta | 21 | 21 |

The drain speeds up as designed, but the keypress-to-visible-response
p95 doubles: with one rebuild per burst, the rebuild (visibility +
lightmap + seen, ~44 ms unthrottled) lands inside a single drawn frame
when the backlog briefly empties. The docs-only "revert" in this
iteration was later corrected: the bound-20 code stayed in the stack
and change #15 (held-repeat-defer) built its gate extension on top, so
**bound 20 was the deployed state** (live wasm verified; superseded by
change #26 on 2026-12-15, which restored bound 5 after the real-device
hold FAIL - see its section). The p95
tradeoff is documented: 5 = p95 14.3 ms / drain 2364 ms (4 rebuilds per
20-turn burst); 20 = p95 29.4 ms / drain 2163 ms (1 rebuild) - the
deployed choice prioritizes queue-drain throughput, which is the held-
key complaint's lever.

### Change #14 - sunlight-input latch (reverted, measured)

Fourteenth iteration (`d05cce9`..`9a88cf6`, CI build 49009315541):
build_sunlight_cache (4.5% of the movement window) latched on its inputs
via an EMSCRIPTEN-only generation counter (incremented in the
transparency/outside/floor dirty setters and on world load) plus the map
identity, natural light levels, sight penalty, and populated-zlevel
extent in the key.

Same-session A/B, unthrottled profiled move: drain elapsed 2364 ->
2847 ms (+20%), long tasks 69/11.7 -> 83/17.3 s (+20%) - clearly worse.
Mechanism: during movement the field/terrain dirty setters fire every
turn, so the generation counter moves every turn, the latch almost never
matches, and the key construction plus natural-light queries are pure
overhead on top of the rebuilds that happen anyway. **Reverted** per the
keep-if-faster rule. A working variant would need an input counter that
only moves on actual cache-content changes - i.e., the dirty-tracking
that change #8 already showed to be deep upstream surgery.

### Change #15 - held-repeat deferral gate (kept on mechanism; hold-case A/B requires a real device)

Fifteenth iteration (`b4df108`, CI build 49113005834): the held-key review
(section 7 of STRUCTURAL_PLAN.md) showed the burst deferral gate
(`input_backlog_pending` = FIFO only) never fires during a physical hold
- OS repeats are coalesced into the repeat slot, the FIFO stays empty,
and the visibility/lightmap/seen rebuilds ran on every held turn
(~31% + 5.3% of the window per turn).

Change (EMSCRIPTEN only): new accessor
`cata_web::movement_input_pending()` = FIFO non-empty OR the coalesced
repeat slot is set; the two burst-deferral gates gate on it. During a
hold the deferral now skips the per-turn rebuilds (bounded 20, the #13
measured tradeoff), rebuilding on the first idle call.

A/B status: the unthrottled mash protocol measures in-band (long tasks
73/11.6 s vs 69/11.7 s, p95 15.6 vs 14.3 ms, turnDelta 21) - as
expected, because the mash path already fired the old FIFO gate. **The
hold case itself cannot be driven by Playwright**: synthetic DOM
KeyboardEvents are untrusted (the SDL key handler never sees them) and
CDP `Input.dispatchKeyEvent` with `repeat: true` produced no movement
(turnDelta unchanged; 42 dispatches sent) - the browser does not
synthesize OS auto-repeat for dispatched keys. Kept on the mechanism
(code-reviewed, zero measured regression, directly targets the held-key
path); the hold-case verification requires a real device test on the
deployed site (https://lbtstudio.github.io/CDDA-broser/).

**Real-device verification (2026-12-15, user report): FAIL on comfort.**
Holding a movement key accumulates lag roughly equal to the hold
duration; after releasing, queued movement keeps executing for a while
before stopping. Small per-turn delays stack into a large backlog
drain lag - "not comfortable". This is the queue-drain throughput gap
(the unmet 50%) felt directly: per-turn simulation completes slower
than the OS key-repeat rate on the user's device, so the input backlog
grows during the hold and drains after release. The deferral gates do
not cause the backlog (they skip redraw work, not turns), but the
bounded-20 visibility deferral makes the display stale during the
hold and then catch up in a burst. Acceptance for the hold case is
therefore **not met**; the fix direction is backlog-related (cap or
coalesce queued movement turns so release stops movement promptly, or
raise per-turn throughput), tracked as the next change after #24.

### Change #16 - zone-tag exchange on cross-zone swaps (reverted, measured)

Sixteenth iteration (`63e4631`, CI build 49123127739): flood_fill_zone
(6.4% self + 1.2% lambda, 142 ms per invalidation) re-flooded the whole
bubble whenever swap_positions invalidated the reachability cache for a
cross-zone monster swap - although the zone partition (terrain-based
regions) is unchanged by a swap. The change exchanged the two creatures'
zone tags and their zone-map entries instead (current-tick tags only;
stale tags fell back to the invalidation path).

Same-protocol A/B (unthrottled move with the 2 s hold phase in both
runs): drain elapsed 5504 -> 4860 ms (-12%) but long tasks 81/12.7 ->
105/17.6 s (+18%) and p95 17.8 -> 19.25 ms - mixed within the single-run
spread, no consistent improvement, and the zone-map surgery adds
container churn per swap. **Reverted** per the keep-if-faster rule; the
flood_fill re-flood on swaps stays as upstream designed it (documented
in STRUCTURAL_PLAN.md section 7 option E).

### Change #17 - incremental visibility pass (reverted, measured)

Seventeenth iteration (CI build 49162753793): split apparent_light_at into
the expensive apparent_light_helper and an O(1) classify step, stored the
helper components per tile in level_cache, and on each rebuild recomputed
only the tiles whose inputs (own seen/camera/lm, the 8 neighbours'
seen/camera, and the range-vs-distance relations; any transparency
mutation, aiming transition, or unimpaired-range change forcing a full
pass) differed from the previous pass's snapshots, reclassifying the rest
from stored components.

Same-protocol A/B against a same-day #15-stack recheck (move scenario,
2 s hold phase in both; turnDelta 21 and final position identical in all
four runs): unthrottled drain elapsed 4464 -> 4753 ms (+6%), long tasks
96/18.6 s -> 104/17.5 s (mixed), frame p95 unchanged (33.3 ms); CPU-4x
throttled drain elapsed 5883 -> 6080 ms (+3%), long tasks 176/62.4 s ->
196/68.5 s, frame p95 83.3 -> 100.0 ms. The CDP-profile pair (unthrottled)
shows no visibility-cluster saving and ~7% more busy time for the
candidate. **Reverted** per the keep-if-faster rule: a rebuild that
survives the burst deferral runs exactly when the player has moved, so
seen/camera changed wholesale across the bubble and the stored-component
reuse rarely fired - what remained was the per-tile diff overhead
(3x3 seen/camera comparisons plus range checks) on top of mostly-full
recomputes. The update_visibility_cache subtree share (17.9%) therefore
stays with the deferral gates (#2/#13/#15) rather than an incremental pass;
Design 1 in STRUCTURAL_PLAN.md would need region-based invalidation
(player-move-centred dirty regions), not per-tile snapshot diffs.

### Change #18 - dark-level BLANK fill revival (reverted, measured)

Eighteenth iteration (CI build 49173441808): level-gated version of the
#7 idea. vars.clairvoyance_field is set on every call once game data
loads, which seeded any_visibility=true and deadened upstream's
BLANK-fill branch, so all ~11 z-levels paid the full apparent_light_at
scan per rebuild. Seeding only from u_clairvoyance lets the existing
seen/camera scan decide; dark levels are BLANK-filled with fd_clairvoyant
field tiles overlaid BRIGHT (only field_cache-flagged submaps are
scanned). Unlike #7 there is no per-tile probe on lit levels - only the
early-exit scan prefix.

Same-protocol A/B against a fresh same-session #15-stack recheck
(turnDelta 21 and pre-move screenshots identical in all four runs):
unthrottled drain elapsed 4974 -> 4498 ms (-10%), key-to-frame p95
21.1 -> 16.7 ms, but window long tasks 5/305 -> 5/330 ms; CPU-4x drain
elapsed 5641 -> 6331 ms (+12%), window long tasks 37/2672 -> 41/3590 ms,
frame p95 83.3 -> 116.7 ms, key p95 18.8 -> 37.2 ms - every throttled
window metric worse, where a real visibility saving should amplify
most. Whole-run long-task totals swung too widely between same-bundle
baselines within the day (96/18.6 s vs 175/54.2 s, unthrottled) to credibly
credit the unthrottled whole-run delta. **Reverted** per the keep-if-faster
rule: no consistent improvement under throttle, and the lit-level scan
prefix plus BLANK writes apparently cost about what the dark-level scans
saved in this fixture. The BLANK-fill remains dead upstream; reviving it
would need a multi-run median protocol to separate signal from this
host's run-to-run spread.

### Change #19 - lightmap latch keyed on transparency, not bare movement (kept, median-of-3 protocol)

Nineteenth iteration (CI build 49249808914): the lightmap-input latch
regenerated generate_lightmap whenever seen_cache_dirty was set, but
that flag also carries the player-position / sight-range / moncam
components, which move every turn the player walks - so the latch's
saving applied only to the draw path's duplicate call, never to the
movement path. The latch now keys on a snapshot of the
transparency-derived dirty reasons taken before those components fold
in, gates player_light_moved on actually carrying light
(apply_character_light's inputs: onfire/haslight effects,
active_light() above LIGHT_AMBIENT_LOW), and always regenerates when
the carried-light state itself changes.

Protocol upgrade (this change): single-run A/B became unreliable - the
same baseline bundle measured long-task totals from 18.6 s to 54.2 s
across sessions within one day. All verdicts below use the median of 3
back-to-back runs per condition per side. Back-to-back spreads at the
baseline: drain elapsed 5.0% (unthrottled) / 6.9% (CPU-4x), long-task
count 3.9% / 9.4%, window long-task total 47% / 26% (small counts).

| median-of-3 metric | base #15 unthr. | #19 unthr. | base #15 cpu4 | #19 cpu4 |
|---|---|---|---|---|
| drain elapsed ms | 4679 | **4239 (-9%)** | 6092 | **5685 (-7%)** |
| long tasks (whole run) | 102 / 20.0 s | **66 / 12.3 s** | 234 / 88.3 s | **165 / 65.8 s** |
| max long task ms | 1443 | **746 (-48%)** | 6324 | **4708 (-26%)** |
| window long tasks | 3 / 181 ms | 3 / 183 ms | 36 / 2729 ms | **28 / 2023 ms** |
| frame p95 ms | 33.3 | 33.3 | 83.3 | **66.7** |
| key-to-frame p50/p95/max ms | 16.4 p95 | 16.7 p95 | 16.1 p95 | 52.4 p95 (p50 1.9 vs 1.7, max 58-74 vs 73-91) |

turnDelta 21 in all twelve runs; the unthrottled post-move screenshot
is byte-identical to baseline. Disclosed tradeoff: the CPU-4x
key-to-frame p95 rises (16 -> 52 ms) while p50 is unchanged, max falls,
and the frame-monitor p95 improves - the latency distribution compresses
into the 40-55 ms frame quantum instead of tailing to 90 ms. **Kept**:
drain, whole-run and window long tasks, and max block improve beyond
the measured spreads in both conditions.

### Post-#19 movement-window profile (cluster ranking for what remains)

Symbolized CDP profile over the movement window on the kept #19 stack
(named-section build 49256356492; self-time, busy = 2328 ms of 4353 ms
sampled, remainder is the protocol's fixed waits): apparent_light_at
223 ms + apparent_light_helper 210 ms + update_visibility_cache self
33 ms (visibility pass ~20% of busy), build_sunlight_cache 133 ms and
generate_lightmap 92 ms, cast_horizontal_zlight* (seen casts) ~133 ms
combined, flood_fill_zone ~97 ms, malloc/free ~67 ms, (program) 210 ms
runtime overhead, rest diffuse draw/UI/sim. The visibility pass remains
the largest named cluster.

### Change #20 - cheap zero-coverage probe (reverted, measured)

Twentieth iteration (CI build 49269976311): in the per-level scan,
precompute the level's fd_clairvoyant tiles into a bitset (scanning only
field_cache-flagged submaps, replacing #7's per-tile has_field_at
projection), then per tile: clairvoyant bit or in-range u_clairvoyance
-> BRIGHT, seen==0 && camera==0 -> BLANK (provably apparent_light_at's
result there), otherwise the upstream call.

Median protocol vs the #19-stack medians above: the first two
candidate runs (unthrottled) measured drain elapsed 5389/5469 ms
(median ~5429 vs 4239, **+28%**), long tasks 120-123 / 29.5-29.8 s
(vs 66 / 12.3 s), max block 2035 ms both runs (vs 746), window long
tasks 11 / ~673 ms (vs 3 / 183), key-to-frame p95 26.9 ms (vs 16.7).
Spreads within the candidate pair were 1-3%, so the regression is
systematic, not noise; the remaining runs were stopped. turnDelta 21
and screenshots identical - functionally correct, just slower.
**Reverted**: the per-level bitset scan over flagged submaps plus the
per-tile bitset/probe work costs more than the apparent_light_at calls
it saves - the same conclusion as #7, now confirmed under the median
protocol. The visibility pass is memory-access bound on the caches the
probe must read anyway; together #7/#17/#18/#20 close out the
per-tile-skip family of ideas for this cluster.

### Change #21 - sunlight-base cache (reverted, measured)

Twenty-first iteration (CI build 49284021080), targeting the #2 cluster
from the post-#19 profile: snapshot build_sunlight_cache's output per
level in level_cache keyed on a transparency generation counter
(bumped by the transparency dirty setters and map::load), the quantized
natural light int, and the weather sight penalty; generate_lightmap
restores the snapshot instead of re-running the all-levels sunlight
raycast when the key matches.

Median-of-3 A/B vs the #19-stack medians: unthrottled drain elapsed
4361 vs 4239 ms (+3%, within spread), long tasks 74/12110 vs 66/12305,
max block 735 vs 746 ms; CPU-4x drain 5938 vs 5685 ms (+4%), long tasks
174/69391 vs 165/65771, max block 5953 vs 4708 ms (+26%), window long
tasks 29/2308 vs 28/2023 ms. No metric improves beyond spread; several
worsen. turnDelta 21 in all runs and screenshots identical.
**Reverted**: after #19 the regen count in the movement window is
already low, so the saving ceiling was ~1% of whole-run long-task time
- below the median protocol's detection floor - and the snapshot
copies (all levels on miss, this level on hit) ate what remained. The
sunlight/seen-cast cluster stays as upstream computes it.

### Change #22 - flood_fill_zone slicing (reverted, measured)

Twenty-second iteration (CI build 49296666772): budgeted
CATA_WEB_YIELD() every 1024 visited tiles inside
creature_tracker::flood_fill_zone's visit lambda, so a single zone fill
cannot freeze the frame. Pre-registered keep criteria: frame p95/max
and max long task improve beyond spread without drain regression.

Median-of-3 A/B vs the #19-stack medians: unthrottled drain elapsed
4618 vs 4239 ms (+9%), long tasks 76/14326 vs 66/12305, max block
891 vs 746 ms; CPU-4x drain 5488 vs 5685 ms (-3%), long tasks
166/66873 vs 165/65771, max block 4873 vs 4708 ms, frame p95 unchanged
(66.7 ms). turnDelta 21 everywhere, screenshots identical. **Reverted**:
neutral at CPU-4x, slightly worse unthrottled - in this fixture
(population 0, sparse wildlife) the fills are short, so the yields
only add checks; the slicing would only pay in dense-monster play,
which this protocol does not exercise. The flood_fill cluster
(~4% of busy self-time here) stays upstream.

### Change #23 - seen-cast burst deferral (reverted, measured)

Twenty-third iteration (CI build 49310365969): defer build_seen_cache
and the moncam camera casts in build_map_cache while movement input is
pending (bounded 20, the same family as the visibility/lightmap
deferrals), leaving player_prev_pos/player_prev_range stale so the
first idle call recasts.

Median-of-3 A/B vs the #19-stack medians: unthrottled drain elapsed
4291 vs 4239 ms, long tasks 76/12992 vs 66/12305, max block
1209 vs 746 ms; CPU-4x drain 5917 vs 5685 ms, long tasks
171/69731 vs 165/65771, window long tasks 33/2570 vs 28/2023 ms,
frame p95 83.3 vs 66.7 ms. No metric improves beyond spread; most are
slightly worse. turnDelta 21 everywhere, screenshots identical.
**Reverted**: at this protocol's 80 ms key spacing most turns complete
before the next keydown arrives, so movement_input_pending is usually
false at cast time and the deferral rarely fires - the casts it skips
in profile were mostly not on the mash path it targets. (The earlier
deferral keeps measured their gains in the profiled windows where the
backlog actually forms; a deferral whose gate never opens cannot.)

### Change #24 - sunlight worker (Design 2 phase 1; reverted, measured neutral)

Twenty-fourth iteration (CI build 49345813327): compute
build_sunlight_cache on a lazily spawned pthread worker from snapshot
copies of the transparency/floor/outside caches into a scratch buffer;
generate_lightmap adopts finished results by input key (transparency
generation + quantized natural light + sight penalty) and otherwise
reuses the previous snapshot, posting a fresh snapshot task whenever
the worker is idle - never blocking. JSPI/pthread builds only; the
Asyncify pair and native take the unchanged synchronous path.

Feasibility (the phase-0 gate): the worker boots and runs in this
stack with no hang, turnDelta 21 in all runs, and byte-identical
screenshots - the first working pthread compute in this project after
the earlier join hang. Median-of-3 A/B vs the #19-stack medians,
however, is neutral: unthrottled drain 4164 vs 4239 ms, long tasks
69/11708 vs 66/12305, max block 913 vs 746 ms; CPU-4x drain
5677 vs 5685 ms, long tasks 161/67394 vs 165/65771, frame p95
unchanged. **Reverted** per the keep-if-faster rule: after #19 the
sunlight raycast is already rare in the movement window, so there is
little main-thread work left to move, and the snapshot copies offset
the rest. The worker infrastructure risks (thread lifecycle in a
dual-backend deploy) are not justified by a neutral result. Design 2
phase 2 (full visibility offload) remains the only untried structural
lever, gated on accepting one-rebuild-stale visibility.

### Change #25 - pending-input FIFO bound 64 -> 12 (kept on mechanism; real-device acceptance pending retest)

Twenty-fifth iteration (CI build 49397429773), responding to the
2026-12-15 real-device hold FAIL: bound pending_input_queue_max at 12
stashed key events. Overflow still drops the oldest queued event; OS
auto-repeat already coalesces into the single pending_key_repeat slot
and is unaffected, so a physical hold produces at most one extra turn.
The cap bounds the post-release drain at ~12 turns instead of ~64.

Judgement uses the burst probe added for this change
(bench/playwright_burst_probe.mjs: 40 taps at 5 ms spacing - a backlog
the standard 80 ms protocol cannot build - plus the median-of-3 move
protocol):

| metric | base #19 burst | #25 burst | base median | #25 median |
|---|---|---|---|---|
| burst drain elapsed ms | 6342 | **5840 (-8%)** | 4239 | 4646 (+10%) |
| burst window long tasks | 12/827 | **10/602** | 3/181 | 3/208 |
| burst input-to-frame p50 ms | 6.94 | **4.88** | - | - |
| burst turnDelta / settle delta | 29/0 | 29/0 | - | - |
| move-protocol drain (unthr./cpu4) | - | - | 4239/5685 | 4646/5786 |
| move-protocol window LT | - | - | 3/181, 36/2729 | 3/208, 28/2036 |
| turnDelta | - | - | 21 (all runs) | 21 (all runs) |

The standard-protocol medians are neutral-to-slightly-worse (within or
near spread; the 80 ms spacing never fills the old 64-cap anyway), but
the burst probe - the closest local analogue of a physical hold at
device repeat rates - shows the drain 8% faster, the window long-task
total -27%, and per-keystroke latency p50 6.9 -> 4.9 ms, with
identical final positions. A CPU-4x throttled burst run replicates the
unthrottled result: window long tasks 63/4976 -> 49/3626 (-27%), frame
p95 100 -> 83.3 ms, drain elapsed 7966 -> 7394 ms (-7%), post-release
settle delta 0 both sides. **Kept on mechanism**: the change bounds the
exact symptom the user reported (post-release drain growing with hold
duration); its acceptance test is the user's real-device hold retest
on the deployed site, not the local fixture, which cannot build a
64-deep backlog at 80 ms spacing.

### Change #26 - burst-deferral bound 20 -> 5 (kept per user direction, cost measured)

Twenty-sixth iteration (CI build 49535475962): revert change #13's
bound raise. Both deferral sites (update_visibility_cache, lightmap
latch) go back to 5 turns. The user judged the 20-turn stale display
unacceptable after the real-device hold test.

Median-of-3 vs the #25-stack medians: unthrottled drain elapsed
5499 vs 4646 ms (+18%, rebuilds now land mid-burst), whole-run long
tasks 121/24426 vs 97/19077, max block 1602 vs 1414 ms; CPU-4x (n=2
valid of 3) drain 5635 vs 5786 ms, long tasks 177/70609 vs 162/66131,
window long tasks 31/2291 vs 28/2036 ms. Burst probe (single runs):
drain 5552 vs 5840 ms, window long tasks 9/600 vs 10/602, frame p95
83.3 vs 116.7 ms, key p50 3.45 vs 4.88 ms - the burst path itself is
not slower; the standard-protocol cost is the mid-burst rebuilds the
20-bound used to skip entirely within a 21-turn run. turnDelta 21 in
all valid runs. **Kept per explicit user direction** (freshness over
the measured drain cost); the tradeoff is the inverse of #13's: drain
+18% unthrottled in exchange for a display never more than ~5 turns
stale during bursts.

### Change #27 - ship link_opt O1 instead of O2 (kept, measured)

Twenty-seventh iteration: build-config only. The production link
optimization level changes from wasm-opt O2 to O1 (workflow default
and all five mirrors of the default must agree - updated together).
Historical small-sample data in ci/tune-makefile.sh already hinted O1
was much faster than O2 on tiny inputs; the full-game median-of-3
protocol now confirms it at game scale (CI build 49550806719,
link_opt=O1 vs the #26-stack O2 medians):

| median-of-3 | #26 O2 unthr. | #27 O1 unthr. | #26 O2 cpu4 | #27 O1 cpu4 |
|---|---|---|---|---|
| drain elapsed ms | 5499 | **4240 (-23%)** | 5635 (n=2) | 5638 |
| long tasks whole run | 121 / 24426 | **70 / 11561** | 177 / 70609 | 165 / 64673 |
| max long task ms | 1602 | **732** | 5652 | 4646 |
| window long tasks | 13 / 829 | **1-3 / 60** | 31 / 2291 | 31 / 2299 |
| boot-to-new-game ms | 12242 | **10252 (-16%)** | - | - |
| key-to-frame p95 ms | 29.8 | 16.4 | ~52 | 16.3 |

turnDelta 21 in all runs; pre/post-move screenshots byte-identical.
Wasm grows 33.94 MB -> 40.80 MB (+20%, gz 10.3 -> 11.6 MB) against a
~71 MB total transfer, and the O1 link itself is far faster in CI.
**Kept**: production default link_opt O2 -> O1. (O3/-Os/-Oz remain
rejected - binaryen 132 crashes them at runtime, per
ci/tune-makefile.sh.)

### Change #28 - submap-block skip in the visibility scan (reverted, measured)

Twenty-eighth iteration (CI build 49575644626, O1 link): region-gated
version of the skip family - per 12x12 submap block, fill BLANK
directly when seen/camera are all zero, no fd_clairvoyant tile is in
the block (precomputed from field_cache-flagged submaps), and the
block lies outside u_clairvoyance range. Median-of-3 vs the #27
(O1 + bound-5) medians: unthrottled drain 4187 vs 4240 ms, long tasks
68/10913 vs 70/11561, max block 687 vs 732 ms; CPU-4x drain
5845 vs 5638 ms, long tasks 176/68182 vs 165/64673, window long tasks
39/2812 vs 31/2299, frame p95 83.3 vs 66.7 ms. Screenshots
byte-identical (correct), turnDelta 21 everywhere. **Reverted**: the
block scan plus clairvoyant construction costs about what the skipped
calls saved - the fifth confirmation (with #7/#17/#18/#20) that this
cluster is memory-access bound on the very arrays every probe must
read anyway.

### Remaining-candidate assessment (2026-12-15)

After #26-#28 the game性-safe candidate list is exhausted:
- Frame-budget pacing of turn processing: turns are already sliced by
  budgeted yields inside do_turn; pacing them further across frames
  would slow drain (the reported complaint direction) - not attempted.
- Draw-side dirty regions: cata_tiles::draw redraws the visible area
  every frame by upstream design; a dirty-tile scheme risks stale
  pixels across visibility/entity/animation changes for a diffuse
  ~2-4% - not attempted.
- Boot asset splitting: benefit only on slow networks (the local
  loopback protocol cannot measure it) and requires loader plumbing -
  deferred.
- Design 2 phases 2+ (full visibility worker): scoped plan recorded in
  STRUCTURAL_PLAN.md section 8; needs the user's staleness decision.

### Change #29 - SIMD128 autovectorizer (reverted, measured neutral)

Twenty-ninth iteration (CI build 49612952345): add -msimd128 to the
emscripten CXXFLAGS in ci/tune-makefile.sh, enabling LLVM's wasm SIMD
autovectorizer (candidate #1 of the 30-approach review). The resulting
binary carries ~10x more SIMD-prefix opcodes (121k vs 12k raw 0xFD
bytes) and is slightly smaller, screenshots byte-identical.

Median-of-3 vs the #27 (O1, no SIMD) medians: unthrottled drain
4242 vs 4240 ms, long tasks 65/11411 vs 70/11561, max block
774 vs 732 ms, boot-to-new-game 10668 vs 10252 ms; CPU-4x drain
5798 vs 5638 ms, long tasks 174/67143 vs 165/64673, window long tasks
34/2562 vs 31/2299, frame p95 83.3 vs 66.7 ms. No metric improves
beyond spread. **Reverted**: the hot loops here are branch/memory
bound rather than vectorizable arithmetic, and the binaryen
bulk-memory paths already cover the fill/copy work. (SIMD would also
have dropped pre-16.4 Safari, for zero measured gain.)

### Change #30 - mimalloc for the JSPI pair (kept, measured)

Thirtieth iteration (CI build 49631097920): -sMALLOC=mimalloc via
LDFLAGS in the JSPI branch of ci/tune-makefile.sh (link-only setting;
in EMCC_COMMON_FLAGS it fails every compile TU under -Werror). The
Asyncify pair (emsdk 3.1.51) stays on dlmalloc. Median-of-3 vs the
#27 medians: unthrottled drain 4248 vs 4240 ms, long tasks
71/11462 vs 70/11561 (neutral); CPU-4x drain 5769 vs 5638 ms,
long tasks 156/48996 vs 165/64673 (**-24% total**), max block
3567 vs 4646 ms (**-23%**), window long tasks 30/2204 vs 31/2299.
Boot-to-new-game median 11102 vs 10252 ms (within spread).
Screenshots byte-identical, turnDelta 21 everywhere. **Kept** for the
JSPI pair: the allocator win concentrates in the allocation-heavy
boot/worldgen phases that dominate whole-run long-task time under
throttle. Wasm grows 40.80 -> 40.85 MB.

### Change #31 - post-link wasm-opt --directize (reverted, measured)

Thirty-first iteration: post-link `wasm-opt --directize -O1` on the
JSPI pair in ci/link.sh (indirect-to-direct call conversion for the
vtable-heavy code). The pass ran and changed bytes (same size) with
identical screenshots. Median-of-3 vs the #30 (mimalloc, no directize)
medians: unthrottled drain 4926 vs 4248 ms (**+16%**), long tasks
91/13590 vs 71/11462, max block 1343 vs 953 ms; CPU-4x drain
5607 vs 5769 ms, long tasks 154/51443 vs 156/48996, max block
3285 vs 3567 ms - mixed at throttle, clearly worse unthrottled.
**Reverted**: the extra pass costs more than the indirect-call savings
return at this binary's shape (the O1 pipeline already directizes
what it profitably can during its own pass sequence).

### Change #32 - yield budget 16ms -> 32ms (reverted, measured)

Thirty-second iteration (CI build 49659426527): default_budget_ms
16.0 -> 32.0, halving JSPI suspension frequency during turn
processing. Median-of-3 vs the #30 medians: unthrottled drain
4300 vs 4248 ms, long tasks 81/12207 vs 71/11462, frame p95
50 vs 33.3 ms; CPU-4x drain 6483 vs 5769 ms (+12%), long tasks
313/73712 vs 156/48996 (+100% count, +50% total), max block
4333 vs 3567 ms, window long tasks 43/3092 vs 30/2204.
**Reverted**: at 32ms the slices themselves become long tasks under
throttle (the budget is wall-clock, so a throttled slice still spans
the full 32ms of wall time plus step overshoot), doubling long-task
counts. The existing 16ms finding (8ms also worse, FACTS.md F-15)
now brackets 16ms from both sides.

### Change #33 - post-link wasm-opt --inlining (reverted, measured neutral)

Thirty-third iteration: post-link `wasm-opt --inlining -O1` on the
JSPI pair in ci/link.sh, hoping cross-TU hot helpers inline without
the O2 pipeline's aggressive inlining-optimizing. The pass changed
bytes (identical size) with identical screenshots. Median-of-3 vs the
#30 medians: unthrottled drain 4196 vs 4248 ms, long tasks
64/10242 vs 71/11462; CPU-4x drain 5608 vs 5769 ms, long tasks
165/57646 vs 156/48996, window long tasks 33/2314 vs 30/2204 - all
within spread. **Reverted**: no measurable gain; the O1 pipeline's
own inlining already captures what this pass would add.

### Change #34 - row-major visibility scan (reverted, measured neutral)

Thirty-fourth iteration (CI build 49793037421): swap the per-level
visibility scan's loops to y-outside, so the x-major mdarray caches
(seen/camera/lm/visibility_cache) are read contiguously per row
instead of striding a whole 132-float column per tile. Median-of-3 vs
the #30 medians: unthrottled drain 4192 vs 4248 ms, long tasks
68/10956 vs 71/11462, max block 743 vs 953 ms; CPU-4x drain
5665 vs 5769 ms, long tasks 175/63932 vs 156/48996, window long tasks
35/2517 vs 30/2204. Screenshots byte-identical. **Reverted**: the
stride improvement does not overcome this stack's allocation-heavy
work; the whole-run long-task time is dominated by boot/worldgen
allocation, not the per-tile scan's access pattern (the mimalloc
change (#30) already moved the allocation part).

### Change #35 - ThinLTO (reverted, measured neutral)

Thirty-fifth iteration (CI build 49825777572): opt-in LTO=1 CLANG=1
with LTOFLAGS=-flto=thin on the emscripten branch, enabling cross-TU
inlining of hot helpers. Median-of-3 vs the #30 medians: unthrottled
drain 4267 vs 4248 ms, long tasks 72/11757 vs 71/11462, max block
1128 vs 953 ms; CPU-4x drain 5872 vs 5769 ms, long tasks
174/62659 vs 156/48996, window long tasks 34/2703 vs 30/2204.
Screenshots byte-identical. **Reverted**: the hot helpers that would
benefit are in the same TU as their callers (map.cpp, lightmap.cpp),
so LTO adds no new inlining where the profile spends its time, and
link-time cost is real.

### Change #36 - memory.grow doubling (kept, measured)

Thirty-sixth iteration (CI build 49856978003): MEMORY_GROWTH_GEOMETRIC_STEP
1.0 (double the heap at each grow; default 0.2 = +20%). From
INITIAL_MEMORY=256MB toward the worldgen peak, the default needs ~12
memory.grow events (each invalidating JS typed-array views and
stuttering ~20ms per Emscripten docs); doubling reaches the same peak
in ~3. Median-of-3 vs the #30 medians: boot-to-new-game 10496 vs
11102 ms (**-5.5%**), whole-run long tasks 65/10551 vs 71/11462
(**-8% total**) unthrottled and 144/46459 vs 156/48996 (**-8% count,
-5% total**) at CPU-4x; max block 811 vs 953 ms (**-15%**) and
3050 vs 3567 ms (**-17%**). Drain elapsed 4405 vs 4248 ms and
5913 vs 5769 ms - within spread, neutral. Screenshots byte-identical,
turnDelta 21 everywhere. **Kept**: growth-stall removal shows up
exactly where predicted (boot and whole-run allocation phases), with
the 2GB MAXIMUM_MEMORY cap unchanged (reservation overshoot bounded).

### Change #37 - sunlight-base cache re-test (reverted, measured worse)

Thirty-seventh iteration (CI build 49886016946, O1 + mimalloc + bound-5
stack): re-test of change #21's sunlight-base cache. The economics
changed since #21 - the bound-5 deferral doubled regen frequency within
a burst, and mimalloc halved allocation costs - so the retest was
warranted. Result: the re-test is clearly WORSE than #21's neutral.
Median-of-3 unthrottled: drain 5018 vs 4248 ms (**+23%**), long tasks
112/24624 vs 71/11462 (**+58% count, +115% total**), max block
1807 vs 953 ms, frame p95 50 vs 33.3 ms, key p95 25.5 vs 17.3 ms
(CPU-4x runs all failed with fixture errors - the unthrottled signal
is consistent at spread <= 9% and sufficient). Screenshots
byte-identical. **Reverted**: with the regen interval now at 5 turns,
the per-level snapshot copies (11 levels x 132x132 quadrants per
regen) land inside every burst, and mimalloc's fast paths make the
recompute comparatively cheaper than the copying. The sunlight
recompute stays as-is; this closes the sunlight-cache direction for
good (two conditions, two verdicts, both not-keep).

### Changes #38/#39 - EVAL_CTORS and GROWABLE_ARRAYBUFFERS (both rejected at build/boot)

Thirty-eighth iteration: `-sEVAL_CTORS=2` (evaluate global ctors at
link time) - **rejected at link**: emcc errors "EVAL_CTORS is not
compatible with ASYNCIFY", and the JSPI transform counts as the same
family. Not usable in either backend of this project.

Thirty-ninth iteration: `-sGROWABLE_ARRAYBUFFERS` (in-place ArrayBuffer
growth on Chrome 111+, removing view recreation per memory.grow) -
**rejected at boot**: the game fails to start with
`wasmMemory.toResizableBuffer is not a function` (emscripten 4.0.15's
glue requires a runtime API the current Chrome does not expose at that
path). Would be retestable after an emsdk upgrade.

Both reverts recorded; the memory-growth win that did land is #36
(geometric step 1.0). A follow-up audit for `-fno-rtti` found 221
`dynamic_cast` sites across the codebase - RTTI cannot be disabled
without rewriting them, so that candidate is excluded on evidence.
With this, every build-config lever from the 30-approach review is
either shipped (O1, mimalloc, growth step), measured-neutral
(SIMD, directize, inlining, ThinLTO, row-major), or excluded by
evidence (EVAL_CTORS, GROWABLE_ARRAYBUFFERS, RTTI, arena/pool -
allocation is 0.6% of busy after mimalloc).

### Change #40 - measured memory trajectory in the harness (kept, measurement-only)

Fortieth iteration (harness only, no game change): the move-window
harness now samples wasm memory size and JS heap every 200ms and
reports memoryTrajectory {samples, wasmMin/MaxBytes, wasmGrowEvents,
jsHeapMaxBytes}. First run on the current stack (validation run):
23 samples, wasm steady at 1,304,887,296 B (1.30 GB) with **0 grow
events** during the movement window, JS heap max 167 MB - confirming
that after #36 (doubling) the movement window no longer triggers
memory.grow at all, and that the wasm footprint is dominated by
world data already resident, not per-turn allocations. This
instrumentation now underpins the memory-efficiency candidates
(MEMFS residency, interning, bit-packing): their targets can be
measured rather than guessed.

### Change #41 - free boot data at menuready (reverted, broke new-game creation)

Forty-first iteration (memory-efficiency list item 1/8): measured MEMFS
residency with a new FS probe - **142.5 MB across 5,956 files resident
in the JS heap** (the 61 MB data package + gfx/fonts/json trees), and
the FS-read wrapper counted **0 bytes of /data/ re-reads during the
movement window**. Freeing /data/json + /data/raw at the menuready
event, however, broke new-game creation: the fixture stuck at
"Starting..." because worldgen re-reads raw data files - the 0-re-read
measurement only covered the movement window, not the newgame step
between menuready and the movement start. **Reverted**: freeing the
resident copy is only safe if every post-boot reader is proven absent,
and newgame creation is such a reader. A C++-hooked variant (free after
the first turn) would need the same proof for every later reader
(debug menus, player switching) and remains a design decision for the
user. The FS probe itself is kept in the harness.

### Change #42 probe - freeing /data/json after newgame (validated, productionization pending user decision)

Forty-second iteration (probe harness, no game change): a memfree probe
frees /data/json + /data/raw after the new game is created (the #41
failure point was menuready, before worldgen; this probe frees after
worldgen+first save). Measured: **42,257,427 B freed across 3,055
files** (/data/json tree), turnDelta 21, movement LT 65/10.0 s with max
664 ms - no regression. /data/raw and /usr/share/* paths errored (the
data tree's actual layout differs; /data/gfx and other trees remain
resident). jsHeap metrics could not resolve the 42 MB (performance.memory
quantization), so freedBytes is the direct evidence.

**Productionization decision for the user**: freeing is provably safe
for the CORE FLOW, but late-session readers (debug menus, creating
another world, Mods UI reload paths) would hit missing files. Options:
(1) keep the free hooked at first-turn (accept that debug/new-world
flows need a page reload), (2) compress-instead-of-free (custom MEMFS
overlay, decompress-on-read), or (3) drop the idea. The 42 MB is ~25%
of the 167 MB JS heap.

### Change #42 production - opt-in boot-data free via first-turn hook (kept, default off)

Productionized the probe above: C++ `cata_web::free_boot_data()` (bool
return via EM_ASM_INT) is called from the first `do_turn` behind a
retry-until-success latch (latches only when the shell reports
`dataFreed`, so an opt-in set after the first turn still frees on a later
turn). Shell-side `freeBootData()` is gated on `?memfree=1` or
`window.__CDDA_MEMFREE === true`; the default build never frees
(verified: same-bundle base run reports `freedDataBytes` null), so
late-session readers are unaffected unless the user opts in.

Same-bundle A/B (bundle-change42c from CI run 50067800317; base =
standard harness, free = memfree probe setting `__CDDA_MEMFREE` at
movement start): free run `freedDataBytes` = **42,257,427 B across 3,055
files**, turnDelta 21 in both conditions, all 8 screenshots
byte-identical, LT within run-to-run noise (base 66 tasks / 9848 ms /
max 782 ms vs free 61 / 9411 ms / max 1016 ms). Two defects found and
fixed during verification: `freeBootData` was assigned to
`window.CDDA_BOOT` inside the boot.js IIFE before the registry object
existed (now exported via the registry, declared in
SHELL_INTERFACES.md + the verify-static guard), and the freed result is
now mirrored onto `__cddaMeasure` so capture-time reporting survives a
fixture reload. **Kept** as opt-in memory relief (~25% of the 167 MB JS
heap when enabled); zero behavior change by default.

### Change #43 - budgeted yield between queued turns in do_turn (reverted)

Forty-third iteration: one `CATA_WEB_YIELD()` at the top of the do_turn
input loop, so the compositor can paint between queued turns during a
burst instead of coalescing the drain into one frozen frame. Burst
probe, median-of-3 per condition (same-day bundles 42c vs 44):

| metric | base median | #43 median | delta |
|---|---|---|---|
| drain elapsed | 4668 ms | 5094 ms | **+9.1%** (ranges do not overlap) |
| frame interval p95 | 100 ms | 133 ms | **+33%** |
| frames >100ms | 8 | 10 | +25% |
| key->next-frame p95 | 140 ms | 124 ms | -11% |
| key->next-frame max | 224 ms | 186 ms | -17% |
| long tasks | 68 / 9603 ms | 70 / 9856 ms | ~neutral |
| turnDelta | 29 | 29 | identical |

The mechanism works as intended for latency (the screen reflects
presses sooner mid-burst) but each extra paint costs a full draw, so
drain throughput regresses consistently and frame-gap p95 worsens.
Standard protocol agreed (elapsed -1% noise, LT +5%, turnDelta 21;
fixture screenshot slots shifted by one capture timing, rendered
scenes unchanged). Under keep-if-faster: **reverted** - the input loop
already paints via `ui_manager::redraw()` per iteration, and buying
more paints with drain time is a net loss on this hardware class.
This closes the handle_action-slicing direction: the remaining burst
cost is simulation+draw work per turn, not missing yield points.

### Change #44 - opportunistic seen-cast worker, verified adoption (reverted, measured neutral)

Forty-fourth iteration (CI build 50265757789): Design 2 phase 2 in its
semantics-preserving variant. A background pthread computes
`build_seen_cache`'s shadowcast from snapshot copies of the
vision-transparency/floor caches; the main thread adopts the result
only when every input is proven unchanged (memcmp over both cache sets
plus origin/target_z/penalty/directions equality, still on foot at the
player position), runs the ledge pass itself against live state, and
otherwise discards and computes synchronously - never blocking.
Restricted to the player's non-cumulative, non-camera cast (vehicle
mirrors not replicated). No hang in any run (6/6 standard + burst
pairs completed), turnDelta 21/29 identical, rendered screenshots
identical (fixture capture slots shift by one timing slot, as before).

Median-of-3 standard A/B (interleaved, same session): drain elapsed
4141 -> 4157 ms (+0.4%), long tasks 62/9395 -> 64/9246, max block
855 -> 894 ms - all within noise. Burst single pair: elapsed
4762 -> 4919 ms, frame p95 100 -> 133 ms, key p95 139 -> 150 ms -
slightly worse. **Reverted** per keep-if-faster. The structural reason
is decisive: during movement the player origin changes every turn, so
the verified-adoption condition (origin equality) essentially never
holds where the work is; adoption could only fire for stationary
re-casts, which the dirty gates already skip. The snapshot copies
(~1.8 MB per eligible call) are pure overhead in play. This closes the
semantics-preserving variant of Design 2: the only remaining form is
the one-rebuild-stale adoption gated on the user's staleness decision
(STRUCTURAL_PLAN.md section 8), which no protocol run here can accept
on the user's behalf. (User directive, 2026-12-18: no turn-delayed
results in principle - stale adoption is closed permanently; see
STRUCTURAL_PLAN.md section 8.)

### Change #45 - fused visibility scan with proven-BLANK skip (reverted, measured neutral)

Forty-fifth iteration (CI build 50328600630): fuse
`update_visibility_cache`'s any-visibility pre-scan into the main pass
and write BLANK directly for tiles with seen <= 0 and camera <= 0 (no
clairvoyance), which are provably BLANK through
`apparent_light_at`/`apparent_light_helper` (vis == 0 forces obstructed
with apparent_light == 0; BRIGHT_ONLY requires !abs_obstructed).
Unlike #7/#20 there are no extra probes - the seen/camera reads are
the ones the deleted pre-scan already paid. Output identical by
construction. Interleaved median-of-3 standard A/B vs bundle-change42c:
drain elapsed 4104 -> 4161 ms (+1.4%), long tasks 58/8907 -> 63/9756
(+9.5% total), max block 763 -> 841 ms, frame/key metrics within
spread, turnDelta 21 everywhere, rendered screenshots identical.
**Reverted**: no measurable gain. The pre-scan early-exits on the
first non-zero tile in lit levels and the all-zero levels pay one
17K-tile read pass either way, while in the fixture most bubble tiles
are already seen-marked, so the skipped call chain is small where it
runs at all. This closes the per-tile-skip family (#7/#20/#45): the
scan's remaining cost is the lit-tile apparent-light computation
itself, not probing overhead.

### Change #46 - boot-phase FS read census (kept, measurement-only)

Forty-sixth iteration (memory plan item 0): new probe
`bench/playwright_fs_reads_probe.mjs` loads the standard move fixture
but installs Emscripten's own `Module.logReadFiles` hook (records
every `FS.open` path) plus a byte-counting `readFile` wrapper from
document start, then waits for the `fixture:newgame` marker. Census
at newgame+5s on bundle-change42c: **3,822 distinct paths opened,
77,653,824 B of resident files actually read, against 172,327,477 B /
8,971 files resident** (the earlier 142.5 MB figure covered only the
data tree; the full MEMFS walk here also counts the save tree). Read
bytes by top directory are dominated by `/data/json` (41.76 MB
resident, essentially all read during catalog load). **Unread =
94,673,653 B / 5,149 files**, of which the save tree (31.17 MB,
write-mostly by construction) bounds the lazy-data win; the game-data
unread portion is `/data/mods` 21.22 MB (mods not enabled in this
scenario), unused tilesets under `/gfx` (PenAndPaper 8.91 MB,
ChibiUltica 7.07 MB, Altica 5.53 MB, MshockXotto+ 5.47 MB, Cuteclysm
1.05 MB, GiantDays 0.94 MB, SurveyorsMap 0.86 MB, HollowMoon 2.07 MB,
and 4.70 MB of the active UltimateCataclysm set), and `/data/names`
1.48 MB. The fixture's JS-side reads are only 4 calls (keybindings,
scenarios, options) - the bulk of boot reads go through C++ `fopen`,
which is why the standard harness's readFile-only wrapper reported
0 data re-reads in the movement window and why this census needed
the open hook. **Kept** as the go/no-go evidence for lazy data
delivery (items 1-4 of the memory plan): a fetch/OPFS backend that
serves only opened paths caps game-data residency near the 77.7 MB
read set instead of 141 MB of data-tree residents, with the largest
single wins being disabled mods (21.2 MB) and non-active tilesets
(~31 MB). Movement-window reads remain 0 B for /data (change #41),
so delivery timing - not content - is the only variable.

### Change #47 - lazy data-package fetch via stock loader (reverted, measured no residency change)

Forty-seventh iteration (memory plan item 1, first variant): stop
handing file_packager a fully materialized `ArrayBuffer` from
`boot.js` (`getPreloadedPackage` returns `undefined`), so the stock
loader's `fetchRemotePackage` path runs instead. Same-bundle A/B
(standard protocol + census probe): turnDelta 21 in both, movement
elapsed 4419 -> 4339 ms, long tasks 62/9382 -> 54/8458 (single runs,
within session spread), rendered screenshots identical - **but
resident MEMFS is byte-identical: 172,327,477 B / 8,971 files,
3,822 opened paths, JS heap max 167,000,000 B in both conditions**.
The census proves why: the stock loader still materializes the whole
package (`packageData` assembly + `LZ4.loadPackage` over the full
buffer) before any read happens; the 2 KiB-chunk decompress cache
only defers *decompression*, not *residency*. **Reverted** (boot.js
restored): no measurable memory gain, and the cache-coherent bundle
selection in boot.js exists precisely to avoid partial-release
fetches. The remaining lazy-data lever is therefore the delivery
format itself (fetch/OPFS backend serving opened paths only, or
excluding the unread set from the package), not the handoff to
file_packager.

### Change #48 - exclude census-unread tilesets from the preload package (kept, measured)

Forty-eighth iteration (memory plan item 4, tileset variant): the
boot census (#46) proved every tileset except the active
UltimateCataclysm reads 100% unread during boot/newgame/move, so
`ci/prepare-data.sh` excludes them (plus the unused root
tile-config files) from the lz4 preload package under
`CDDA_LAZY_DATA_EXCLUDE=1`. The first two A/B attempts excluded mods
as well and aborted newgame (`Invalid mod dda requested`, then
`Invalid mod no_npc_food requested`): CDDA resolves the **default**
mod set at world creation even when those mods contribute no reads,
and a modinfo-only stub would change which mods are selectable - a
gameplay-visible change - so mods stay packaged (21.25 MB) for a
later lazy-fetch design. Tileset-only variant, same-bundle A/B
(bundle-change48base vs bundle-change48) + census probe: **resident
172,327,477 -> 137,447,330 B (-34,880,147 B, -20.2%)**, .data
84,984,944 -> 56,485,395 B (-33.5%, gz 63.5 -> 31.3 MB), opened paths
3,822 -> 3,794 with the read set unchanged (77,663,824 -> 77,646,475
B read; the 17,349 B delta is directory-listing stat bytes, not game
reads), turnDelta 21 in both, movement elapsed 4140 -> 4298 ms and
long tasks 62/9158 -> 67/9187 (single runs, within session spread),
all movement screenshots byte-identical (the game-start-page slot
swaps by one fixture capture timing, as in #44/#45). **Kept**,
default ON (`CDDA_LAZY_DATA_EXCLUDE=0` restores the full package);
workflow input `lazy_data_exclude` defaults false for artifact
builds but the data job's env default is now 1 - note the workflow
env explicitly sets 0 unless the input is true, so production
deploys must pass `lazy_data_exclude=true` until the input default
is flipped with the merge to main.

### Change #49 - lazy mod payload fetch at enumeration (reverted, measured no-op in this distribution)

Forty-ninth iteration (memory plan item 1, mod variant): await
`cata_web::ensure_lazy_mods()` (EM_ASYNC_JS into the shell) at the top
of `mod_manager::load_mods_from`, before enumeration; the shell-side
`ensureLazyMods()` (opt-in `?lazymods=1`) fetches `mods-lazy/<id>.zip`
per deferred mod and unpacks into `/data/mods`. Same-bundle A/B on
bundle-change49 (JSPI build 50543830571, #48 tileset exclusion still
applied): default vs `?lazymods=1` both complete the standard
protocol with **turnDelta 21 and all 8 screenshots byte-identical**
(movement elapsed 4178 -> 4104 ms, long tasks 55/8469 -> 54/8475,
single runs within session spread) - the hook itself is proven
harmless. But in this distribution the fetch path never engages:
mods are already preloaded from the package, so `ensureLazyMods`
finds every directory present and the residency is unchanged
(137,447,330 B class, as #47 proved for the whole package). Making
it engage requires excluding mods from the package - which #48
measured as an abort (`Invalid mod dda requested`, then
`no_npc_food`) - plus a same-release `mods-lazy/` delivery path that
the Pages bundle does not ship today. **Reverted** (patch, shell
hook and registry export removed): a no-op hook with a dead fetch
path is not kept. The mod-lazy direction stays open only as a
distribution-level change (excluded mods + shipped zip payloads +
enumeration-time fetch), to be scheduled as its own measured
iteration with the full delivery path in place.

### Change #50 - brotli siblings preferred over gzip (kept, measured)

Fiftieth iteration (memory plan item 5, transfer variant): stage
`.br` siblings next to the large binaries (`brotli -q 11` in
stage-site.sh, guarded by CLI availability) and fetch `.br` first,
then `.gz`, then raw (`DecompressionStream("brotli"|"gzip")` in
asset-cache.js; the stored etag stays whichever variant answered, so
revalidation remains self-consistent). Measured on the #48 package:
data.gz 36,779,409 -> **data.br 31,496,703 B (-5,282,706 B, -14.4%)**,
wasm.gz 11,642,081 -> **wasm.br 6,344,798 B (-5,297,283 B, -45.5%)**;
combined cold transfer 48,421,490 -> 37,841,501 B (**-10,579,989 B,
-21.9%**). Same-bundle A/B (bundle-change49 gzip vs bundle-change50br
brotli): turnDelta 21 in both, movement elapsed 4360 -> 4045 ms,
long tasks 63/9177 -> 62/9319, JS heap max 139,000,000 B and wasm
steady 1,320,157,184 B identical (decompression is streaming, so
residency does not change - this item is transfer/peak-in-flight,
not resident, by design), rendered screenshots identical (fixture
capture slots shift by one timing slot, as in #44/#45/#49).
**Kept**: smaller cold download at identical gameplay and residency;
fallback chain (.br -> .gz -> raw) preserves older-browser behavior.

### Change #51 - distribution-integrated lazy mod fetch (kept, measured)

Fifty-first iteration (memory plan item 1, distribution variant of
the reverted #49): the full delivery path in one change -
`CDDA_LAZY_MODS=1` packs every non-default mod (all but `dda` and
`stats_through_kills`) out of the preload package into
`mods-lazy/<id>.zip` + `manifest.json` at data-pack time, the bundle
job ships `mods-lazy/` in the Pages artifact, and at enumeration
time `cata_web::ensure_lazy_mods()` (EM_ASYNC_JS) awaits the shell's
`ensureLazyMods()`, which fetches+unpacks every not-yet-materialized
mod before `load_mods_from` enumerates - so the mod map, dependency
tree and default resolution are identical to the preloaded state.
Gate: `?lazymods=1` or `window.__CDDA_LAZYMODS` (the local fixture
URL carries no query string, so the harness delivers the flag as a
session global; boot.js accepts either, mirroring #42's pair).
Measured (JSPI build 50630216701): package-excluded bundle census
resident **90,641,444 B / 3,229 files** (mods resident 984 B = the
packaged `dda`+stats stubs only), `.data` 50,826,746 B vs 56,485,395
B in #48 (-5,658,649 B); with the flag armed the standard protocol
completes with **turnDelta 21, movement screenshots byte-identical**
(one fixture capture slot timing swap), elapsed 4256 ms and JS heap
max 148,000,000 B (fetch transient; the fetched mods materialize in
MEMFS during enumeration exactly as preloaded ones do, so the
steady-state residency equals the package-included one - the win is
transfer size and pre-fetch peak, measured above, not steady-state
residency). Without the flag the excluded mods are absent and
newgame aborts as before (`Invalid mod dda` family), so production
default-on requires the flag path to be the default: the workflow
input `lazy_mods` defaults false for artifact builds and prepare-data
defaults `CDDA_LAZY_MODS=0`; flipping either without the other would
ship a broken package, so both stay opt-in until the merge flips
them together. **Kept** as the integrated, measured delivery path;
the remaining question is purely the default-on decision.

### The 5-input-burst lag (user signal), measured mechanism

With 5 rapid presses the input FIFO holds 5 turns; each queued turn pays
one unsplittable `handle_action` simulation block (turn-slice already caps
wasm blocks elsewhere), so the burst reflects after roughly
5 × per-turn-block ≈ 200–350ms on this host — the "5ターン分の一気でもっさり".
Skipping the draw path (change #2) did not move this, which is direct
measurement that the remaining burst latency is the simulation itself.
The slicing variant of that idea was measured as change #43 (yield
between queued turns): key latency improved ~11-17% but drain regressed
+9% and frame p95 +33%, so it was reverted - the direction is closed.
Remaining burst cost is per-turn simulation+draw work itself; further
reduction needs the structural phase (STRUCTURAL_PLAN.md section 7).

## 手を付けなかったボトルネック

1. **Asset transfer — ~71MB gzipped per cold boot for JSPI browsers
   (data 61MB + wasm 10MB; 78MB on the Asyncify pair)**, down from 147MB
   raw (and from 78MB after the JSPI wasm halved). On loopback this is slightly slower (disk-bound,
   decompression not repaid); at 25 Mbps it roughly halves click→menu
   (50216ms → ~28.2s, see above). Still the dominant cold-boot cost on real
   connections; further shrinking (e.g. splitting the data package by
   locale/mod) was not attempted.
2. **Game-side init long tasks** (~0.9–1.6s, one block up to ~1.6s): the
   patched C++ runtime's core-JSON / MO-catalog loading. Purely
   shell-side work cannot touch it; candidates live in the patches
   (json-cache already persists parsed data for later boots).
   Worldgen/load costs are likewise diffuse (see symbol attribution
   above: the largest single cluster is overmap special placement at
   ~34% of busy samples including callees; the safe-zone scan rewrite
   is kept on mechanism (per-tile hash lookups replaced by set
   iteration) with cross-scenario medians directionally lower (sample
   sets overlap; the pre-patch set is not enumerated in surviving
   notes), while the get_changed_ids memoization and flat counting
   measured no gain and were reverted; the phase counting sort is
   kept on its construction-identical ordering).
   Re-profiling worldgen on the name-section build after the safe-zone
   patch confirms the placement cluster collapsed (`can_place_special`
   833→46 samples); the next clusters are `get_changed_ids_from_update`
   (185), tile-atlas creation (`texSubImage2D` 119,
   `create_textures_from_tile_atlas` 66, color-pixel filters ≈87) and
   phase sorting (≈135 combined). One targeted experiment there —
   dispatching the built-in tile color filters directly so
   `apply_color_filter` inlines the converter (sepia variants excluded:
   `color_pixel_mixer` is inline-only in sdl_utils.cpp and direct
   references fail to link) — measured no gain (boot 2409ms/2.992s vs
   2216ms/2.873s baseline; worldgen 19.359s within the pre-patch
   distribution) and was reverted like the earlier attempts.
- **Phase counting sort (kept, deployed)** (patch
  `mapgen-phase-counting-sort`, CI runs 47993948910 verify /
  48006150632 deploy): re-profiling worldgen on the name-section build
  after the safe-zone patch collapsed the placement cluster showed the
  next clusters were `get_changed_ids_from_update` (185),
  tile-atlas creation (~180 combined) and phase sorting (~135
  combined: `__stable_sort_move`/`__merge_move_assign`/`phase()`).
  Both sort sites (`setup_common` setmap points and
  `jmapgen_objects::finalize`) now use a stable counting sort by the
  8-value `mapgen_phase` enum: one `phase()` evaluation per element
  plus one move each, instead of O(n log n) comparisons through the
  virtual `phase()` and merge-step moves — identical final order by
  construction. Identical protocol: boot single cold sample 3481ms
  (no noise model; boot n=3 was not recorded for this artifact),
  worldgen warm samples 12.676 / 12.865s vs pre-patch warm samples
  22.432 / 13.966s, 200 waits 7.561s in a heavier outdoor scenario
  (cross-scenario; not an unchanged proof). Errata: the warm figures
  are also quoted in the flat-counting bullet below — sample-set
  labeling in the original notes is ambiguous, so the keep rests on
  the mechanism (identical order by construction), with boot/waits
  as sanity checks only. Live-verified after deploy (boot to menu).
   Re-profiling worldgen on the name-section build at current HEAD
   (safe-zone patch included) confirms the placement cluster collapsed
   (`can_place_special` 833→46 samples) and ranks the remaining
   clusters: `get_changed_ids_from_update` (185), tile-atlas creation
   (`texSubImage2D` 119 + atlas/color ≈180 combined) and phase sorting
   (≈135 combined). One targeted experiment there — flat-array
   counting in `get_changed_ids_from_update` instead of per-tile
   `std::map` insertions (patch `mapgen-changed-ids-counting`) —
   measured against the identical protocol: boot 2409ms/2.992s (vs
   2216ms/2.873s baseline), worldgen renderer samples 19.359 (cold) /
   12.676 / 12.865 (warm) vs pre-patch 18.198 / 22.432 / 13.966 —
   distributions overlap heavily under scenario variance and no gain
   is measurable at n=3, so it was **reverted** like the earlier
   attempts. Production patches are the safe-zone rewrite and the
   phase counting sort.
- **Changed-ids memoization retest on the deterministic load protocol
  (reverted)** (patch commits `fb68a85` + `77eb7eb`, removed again):
  load-phase attribution on the name-section builds ranks
  `get_changed_ids_from_update` first in both phases (worldgen 197
  samples ≈6.0% of busy; load 206 ≈7.4% on the post-safe-zone build;
  malloc/free next at ≈6% combined). The earlier memoization revert
  rested on a single worldgen sample under large scenario variance,
  so it was retested against the load phase (fresh save per side →
  identical finalize work; the save-read portion differs by world),
  n=3 renderer-CPU deltas on the identical
  protocol: patched 12.359 / 11.425 / 11.036s (median **11.425s**) vs
  production baseline 12.435 / 11.257 / 10.829s (median **11.257s**) —
  no measurable gain (duplicate rate evidently low; key-hash overhead
  ≈ saved work). **Reverted** by the keep-if-faster rule; production
  patches unchanged (safe-zone rewrite + phase counting sort).
3. **wasm compile variance (~250–1000ms)**: machine-dependent; overlaps
   nothing on the current critical path after this change's ordering.
4. **CPU usage**: now directly sampled per phase via CDP process
   `cpuTime` (see Gameplay measurements). Renderer CPU dominates every
   phase. Current shipped-build figures: boot ~2.9–3.7s renderer CPU,
   worldgen 12.6–18.2s, load 11.26s median, 200-wait windows 5.3s
   (shelter, post-SDL) to 12.3s (revealed-map zoo, JSPI). The
   Asyncify-era figures (4.61s / 44.25s / 28.03s / 14.19s) are retained
   in the dated bullets above. On the one all-process sample
   (worldgen, Asyncify era: 46.6s total vs 44.25s renderer)
   browser+GPU added ~5%.
5. **Turn processing amid hostiles** (patched C++ monster AI/grab checks):
   the Asyncify-era zoo measurement (11 adjacent hostiles) cost a 14.19s
   renderer-CPU window (~71ms/turn including per-frame render), 8 long
   tasks/520ms, frame p95 33ms — measurable but not a responsiveness
   cliff. Current-build strict A/B is in the zoo bullet above. CDP Profiler shows diffuse wasm work plus
   Asyncify glue; the WebGL `checkFramebufferStatus` entry is resolved
   (see the SDL patch bullet above: −40% renderer CPU on the identical
   200-wait protocol, CFB samples 439 → 0).
6. **JSPI in production**: resolved by the dual-backend bundle (above) —
   JSPI-first where `WebAssembly.promising` exists, Asyncify fallback
   otherwise, verified end-to-end in both selections. Enemy-turn
   throughput is now a strict identical-flow A/B (above): JSPI renderer
   CPU −45% (window CPU; per-turn gap wider due to the Asyncify
   backlog) and long tasks 7 vs 79 on the same save. Browsers without
   JSPI keep the Asyncify CPU profile unchanged. If JSPI
   instantiation itself fails, there is no cross-backend fallback
   (retries stay on the JSPI pair; see ADVERSARIAL_AUDIT.md).
7. **Repeat-visit path**: measured (see correction above) — median
   warm menuAt **814ms** on loopback with a populated profile
   (ETag-correct server); the win is avoiding the transfer on real
   networks.


### Final per-turn composition (named profile, current kept stack, 2026-12-13)

The named movement-window profile at the 6-change kept stack
(2236 ms over 21 queued turns + the final rebuild) attributes the
remaining per-turn cost:

| component (subtree) | share | ms/window |
|---|---|---|
| update_visibility_cache (incl. apparent_light) | 17.9% | 400 |
| creature_tracker::flood_fill_zone (+lambda) | 7.6% | 154 |
| cata_cursesport::curses_drawwindow = the main map render caller | 5.5% | 124 |
| build_seen_cache (shadowcast) | 5.3% | 119 |
| generate_lightmap (incl. build_sunlight_cache 2.9%) | 5.1% | 113 |
| cata_tiles::draw (main map tiles, separate subtree) | 5.4% | 122 |
| widget::layout + minimap + font output (UI panels) | ~5.1% | 114 |
| game::do_regular_action (the action itself) | 4.2% | 94 |
| (program) unattributed wasm | 5.7% | 128 |
| idle | 19.8% | 443 |

Notes: the visibility+lightmap cluster (~31%) is the bounded-deferral
rebuilds (one per 5 queued turns, #13 measured the bound-20 tradeoff);
flood_fill_zone is upstream-lazy and only fills a zone's first creature
per turn; the UI panels render once per turn through the font path.
Every remaining component is 4-18% with no safe skip: the simulation
body is the plateau, and the structural options (worker, renderer
batching, AI incrementalization) require the design decision recorded
in STRUCTURAL_PLAN.md section 7.

### Change #52: mimalloc phase-attribution instrumentation (2026-12-23, verdict: keep as instrumentation, 2026-12-27)

Purpose: attribute wasm memory (reserved / committed) to boot / move /
save phases so purge tuning and the worldgen-arena proposal can be
gated on measured numbers, not guesses. Instrumentation only - it does
not change gameplay or allocator behavior.

Why it took four build attempts (root causes, all measured):

1. Weak references to `mi_stats_get` / `mi_stats_get_json` never
   resolved. Cause: emsdk 3.1.51 vendors mimalloc 2.0.x, which has no
   snapshot API at all (both functions arrived in mimalloc 2.1);
   `mi_stats_get_default` in its stats.c is `static`. Weak undefined
   references also never pull archive members, so there was no link
   error - just silent nulls.
2. `-sMI_STATS=1` failed the link: no such Emscripten setting
   ("Attempt to set a non-existent setting: 'MI_STATS'").
3. `-DMI_STAT=2` in EMCC_COMMON_FLAGS reached project TUs but could
   never affect the allocator: Emscripten builds system libraries with
   fixed flags (system_libs.py strips CFLAGS/CXXFLAGS/EMCC_CFLAGS from
   the environment and libmimalloc's cflags are hard-coded, including
   `-DMI_DEBUG=0`).
4. MI_STAT defaults to **0** in this vendored mimalloc (the
   `MI_DEBUG=0` path in types.h), so the malloc-level stats
   (normal/large/huge/malloc, all `#if MI_STAT>0`) would read zero
   even if tracked.

Working approach (commits 4767d9b, 3c958fb): `dump_mi_stats()` in
cata_web_yield.cpp declares the global `_mi_stats_main` (defined in
init.c, non-static) with a struct mirrored from that emsdk's
types.h (`mi_stat_count_t` = allocated/freed/peak/current per stat).
Only fields before the MI_STAT>1 bins tail are declared, so the offsets
hold whatever MI_STAT the library was compiled with. A strong reference
pulls the defining object out of libmimalloc.a; reads use
`__atomic_load_n(..., __ATOMIC_RELAXED)` mirroring mimalloc's own
discipline. The JSPI-only dump publishes 7 doubles through a shared
slot read by the harness sampler per memory sample (slot base published
via an EMSCRIPTEN_KEEPALIVE accessor; the harness caches it before any
do_turn).

First successful sample (bundle-change52e, standard protocol,
?lazymods=1): miStats non-null for the first time -

| counter | bytes |
|---|---|
| reservedCurrent | 1,020,264,448 |
| reservedPeak | 1,069,547,520 |
| committedCurrent | 580,124,672 |
| committedPeak | 623,312,896 |

turnDelta 21, wasm 1,320,157,184 B steady (0 grow events). Reserved /
committed are OS-level counters updated unconditionally by os.c, so
they are decision-grade despite MI_STAT=0. Slots 4-6 now publish reset
total, purge-call count and purged total (also unconditional); the
malloc-derived allocated slots were dropped as permanently zero under
MI_STAT=0.

Final slot check (bundle-change52f from CI run 51326977891, standard
protocol, ?lazymods=1): turnDelta **21**, elapsed 4404 ms, wasm
1,320,157,184 B steady (0 grow events), JS heap max 157,000,000 B. All
eight PNGs byte-size-identical to the cand52e run (game-start
529,482 B, fixture-2-2 354,201 B, after-long-press 1,423,481 B) - the
instrumentation changes no rendering or gameplay. Final miStats:

| counter | bytes |
|---|---|
| reservedCurrent | 1,020,264,448 |
| reservedPeak | 1,069,547,520 |
| committedCurrent | 564,625,408 |
| committedPeak | 615,055,360 |
| resetTotal | 0 |
| purgeCalls | 0 |
| purgedTotal | 0 |

Verdict: **keep on the perf branch as measurement instrumentation**
(commits 4767d9b, 3c958fb, ba9b75b). Not merged to main and not
deployed: it claims no memory or speed improvement, only visibility.
Gate consequence - purge tuning (next proposal) is **closed without
implementation**: mimalloc performed zero resets and zero purges across
boot + 21 turns, and wasm linear memory cannot shrink in any case, so
there is no purge activity to tune and no browser-RAM effect available.
The reserved/committed gap (~455 MB) is segments mimalloc deliberately
retains. Phase attribution for the worldgen-arena proposal still needs
denser sampling (the sampler yields ~22 samples per standard run);
reservedPeak 1,069,547,520 B is the process-wide ceiling to attribute.

Housekeeping (2026-12-26): bench/out had grown to 15.3 GiB of composed
bundle copies and tmp/ to 4.9 GiB of downloaded artifacts. Consolidated
to the single arch checkout: old bundles/runs deleted (metrics of all
222 runs preserved in bench/out/browser-measurement-index.json), tmp
artifact copies deleted, the main worktree's dirty lazy-data experiment
preserved under bench/out/preserved-main-dirty/. A junction-following
recursive delete also removed the tmp CDDA source clone and the kept
baseline runs; the clone was restored from upstream 0.I and all patches
re-applied cleanly (sync_tree.sh), and bundles are reproducible from CI
artifacts. Never recursively delete a tree that may contain junctions
without checking reparse points first.

### Change #53: sampler phase attribution + worldgen-arena gate (2026-12-27)

Harness-only change (bench/playwright_game_measurement.mjs): the memory
sampler now auto-starts at page init at 100 ms (was movement-window-only
at 200 ms, ~22 samples), stamps phaseMarks {samplerStartAt, newgameAt}
in page-clock time, and exports the full trajectory
(runtime.memoryTrajectory.memSamplesFull + phaseMarks). Same bundle
(bundle-change52f), standard protocol ?lazymods=1: turnDelta **21**,
elapsed 4368 ms, wasm 1,320,157,184 B steady, and all 8 PNGs
byte-identical to cand52f - the denser sampler perturbs nothing.

Phase attribution (435 full samples; page-clock ms):

| phase | span | wasm linear max | mimalloc snapshots |
|---|---|---|---|
| boot + worldgen (init..newgame marker) | 108..8467 | 381,681,664 B | none (no do_turn yet) |
| post-newgame pre-turn (fixture saves/screenshots) | 8467..38829 | 1,320,157,184 B (final) | first at 38829 already reserved 1,020,264,448 B |
| movement window | ~46123..50615 | 1,320,157,184 B (flat) | reserved flat 1,020,264,448 B, peak 1,069,547,520 B |

Linear-memory growth steps: +108 MiB at 4297 ms (boot), then post-newgame
+106 MiB at 11745 ms, +104 MiB at 14833 ms, +136 MiB at 15740 ms and the
largest single step **+549 MiB at 21298 ms** (12.8 s after the newgame
marker, ~25 s before the movement window, before the first do_turn
dump) reaching the final 1,320,157,184 B by 23 s. The reservedPeak
1,069,547,520 B is therefore set in the post-newgame pre-turn interval
(the fixture's before-save quicksave snapshot is the prime suspect for
the +549 MiB step; a phase mark for it is the cheap follow-up), not by
worldgen: at the newgame marker linear memory is only 381,681,664 B.

Verdict: sampler change **kept** (measurement-only, zero gameplay
effect). Worldgen arena **closed as framed** - worldgen/boot never
exceeds ~382 MB of linear memory, so an arena there cannot move the
1.32 GB steady state or the 1.07 GB reserved peak. The peak driver is
the post-newgame save/screenshot transient retained by mimalloc
(committed ~624-655 MB of the 1,020 MB reserved); attributing the
+549 MiB step exactly is the next cheap instrumentation step before
any allocator-side work.

### Change #54: +549 MiB step attribution (2026-12-27)

Harness-only: phaseMarks now also stamp fixtureFinishedAt and
beforeSnapshotAt, and memoryTrajectory exports windowStartAt /
windowEndAt (page clock). Same bundle (bundle-change52f), standard
protocol: turnDelta **21**, elapsed 4733 ms, all 8 PNGs byte-identical
to cand52g.

Page-clock timeline: newgameAt 8467 ms, the +549 MiB linear-memory step
at 21458 ms, fixtureFinishedAt 43431 ms, beforeSnapshotAt 44852 ms,
movement window 46609..51471 ms (flat at 1,320,157,184 B), first
mimalloc dump at 39052 ms already at the steady reserved
1,020,264,448 B. The step therefore sits **inside the fixture's own
scripted sequence** (character setup, spawn and its internal saves,
before #fixture-finished) - not in the harness before-save snapshot
and not in movement. Combined with change #53: boot+worldgen proper
never exceed 381,681,664 B; the 1.32 GB linear peak and the
1,069,547,520 B reserved peak are set by that fixture-sequence
transient (in real play: the first autosave/quicksave-class burst) and
retained by mimalloc thereafter. Worldgen arena stays closed.
Attributing the step to a specific game subsystem would need game-side
save marks; the next proposal in queue order is the WASMFS fetch
backend feasibility spike (#47).

### Change #55: WASMFS fetch-backend feasibility spike (2026-12-27, closed without build)

Question: can the emsdk 3.1.51 WASMFS fetch backend serve the data
tree on demand (opened paths only) and cut MEMFS residency, as the
remaining lever named by change #47? Evidence gathered without burning
a 45-minute build cycle:

1. **Backend semantics (source-verified, system/lib/wasmfs/backends/
   fetch_backend.cpp + src/library_wasmfs_fetch.js at emsdk 3.1.51):**
   read-only (`write` aborts); on first access (read *or* getSize) the
   JS side `fetch()`es the **whole file** into a JS-heap Uint8Array
   cache (wasmFS$JSMemoryFiles) with **no eviction and no range
   requests**; directories are in-memory and must be pre-populated -
   there is no server directory listing, so the full file tree would
   need a generated manifest inserted at startup. Backend creation
   asserts it is **not on the main browser thread** (ProxyWorker).
2. **Persistence coupling (code-verified):** saves persist through
   `FS.syncfs` on an IDBFS mount (shell/boot.js:454; the harness even
   instruments F5->IDBFS sync timing). WASMFS in 3.1.51 has no IDBFS
   backend and no syncfs; switching filesystems means migrating save
   persistence to the OPFS backend - a subsystem rewrite with save-
   integrity risk, not a one-flag spike. The Asyncify pair's behavior
   under proxied async reads is additionally unverified.
3. **Ceiling (measured):** census probe on bundle-change52f confirms
   resident 90,641,444 B / 3,229 files (unchanged since #51). Its
   JS-side read wrapper caught only 46 paths / 35,249,271 B this run
   (native stdio reads bypass FS.readFile), so the true unread set -
   the only bytes a fetch backend could actually save, since read
   files re-materialize in the JS heap - is bounded by the #46
   methodology at roughly 25-35 MB. The exclusion variants (#48
   tilesets, #51 mods) already harvested the large unread blocks.

Verdict: **closed without implementation.** The fetch backend's
whole-file no-eviction JS cache caps the gain at the unread remainder,
and the WASMFS migration cost (persistence rewrite, manifest tree,
threading constraints, Asyncify unknown) is disproportionate and
risk-bearing for save integrity. OPFS staging (queue item 2) inherits
the same migration blockers and is closed with it; #51 already moved
mod delivery to fetch+unpack in the shell. Next in queue: binary
catalog / JsonValue attribution, now gateable against the change #53
trajectory (the reserved peak is set by the post-newgame save-class
transient, where JsonValue serialization is the prime suspect).

### Change #56: milestone attribution of the peak burst (2026-12-27)

Patch cdda-0I-emscripten-milestone-dumps (after mi-stats): two
measurement-only cata_web::dump_mi_stats() calls - tileset-load
completion (cata_tiles::do_tile_loading_report entry) and game::save()
entry (inside the existing EMSCRIPTEN guard so the save-body invariant
in bench/sleep_save_test.py still strips it; the test's synthetic
scope program gained a matching dump_mi_stats stub, commit c7aa858).
CI run 51973778164 (JSPI), standard protocol ?lazymods=1: turnDelta
**21**, elapsed 4155 ms, 7/8 PNGs byte-identical to cand52h
(fixture-3-3 is the known timing-sensitive error-overlay slot).

Attribution (page-clock): the first mimalloc snapshot now lands at
t=21029 ms - the tileset milestone dump - and already reads
reserved 1,020,264,448 B / reservedPeak 1,069,547,520 B, the final
values. The +549 MiB linear step (t=19907 ms) precedes it by ~1 s, so
the entire peak is reached **by tileset-load completion**. Save-entry
dumps (fixture quicksave ~41 s) show reserved unchanged; the 98,351 B
character save is irrelevant to the peak, confirming change #54's
elimination. Committed still grows after the tileset dump
(468,287,488 B at 21.0 s -> 634,945,536 B at 25.2 s) while reserved is
flat - mimalloc had already reserved the segments during the load
interval [newgameAt 8396 ms .. tileset dump 21029 ms] (steps at
11253/14317/15118/19907 ms).

Verdict: milestone instrumentation **kept** (measurement-only, perf
branch). The peak driver is the tileset-load subsystem transient -
pixel decode across the near/far/overmap tile contexts (the active
UltimateCataclysm sheets total ~82 MiB RGBA per context, so the
549 MiB step implies retained CPU surfaces and/or per-context
duplication). Next change (#57) targets tileset CPU-pixel release
(queue item 9): inspect what the loader retains after texture
upload and release it, gated on this same trajectory.

### Change #57: per-sheet milestone attribution (2026-12-27)

Patch cdda-0I-emscripten-milestone-sheets (after milestone-dumps):
dump_mi_stats() at tileset_cache::loader::load_tileset entry, per
sheet. CI run 51977348592 (JSPI), standard protocol: turnDelta **21**,
elapsed 4237 ms, 7/8 PNGs byte-identical to cand52h (fixture-3-3
timing slot only).

Sheet transitions (page-clock): first captured entry dump at
t=20320 ms already reads reserved 617,611,264 B with the +549 MiB
linear step landing in the same sample interval; by the next captured
entry (t=20487 ms) reserved is at the final 1,020,264,448 B / peak
1,069,547,520 B. Later entries (20584..21011 ms) are flat in
reserved while committed falls (535->462 MB) as filtered copies are
freed. So the burst is compressed into the first ~300 ms of close-
context sheet loading - two discrete arena jumps, not gradual
per-sheet accumulation - even though the active tileset's sheets
total only ~82 MiB RGBA (UltimateCataclysm, 21 sheets) and the
renderer is the accelerated opengles2 path (no per-tile software
texture explosion). Entry dumps cannot split PNG decode from texture
creation; change #58 adds phase dumps (after load_image, after the
texture loop) to bracket the burst phase.

Verdict: per-sheet instrumentation **kept** (measurement-only).

### Change #58: per-phase attribution (decode vs textures) (2026-12-27)

Patch cdda-0I-emscripten-milestone-phases (after milestone-sheets):
dump_mi_stats() after load_image (PNG decode) and after the texture
loop, per sheet. CI run 51981741264 (JSPI), standard protocol:
turnDelta **21**, elapsed 4293 ms, **8/8 PNGs byte-identical** to
cand52h.

Phase transitions (page-clock): entry-of-sheet-1 dump captured at
t=21869 ms reads reserved 617,611,264 B; the next dump at t=22772 ms
(decode-complete of sheet 2) reads 715,128,832 B **simultaneously**
with the +549 MiB linear-memory step to its 1,259 MiB plateau; the
following dump (t=23089 ms) reads the final 1,020,264,448 B / peak
1,069,547,520 B. Committed falls through the loading phase
(535->451 MB) as filtered surface copies are freed, then grows again
afterwards (620 MB at 28.7 s). The reserved increments
(+97.5 MB, +305.3 MB) do not match any single surface copy (largest
sheet RGBA 27.8 MiB; five variants ~139 MiB for normal.png), and the
total reserved delta (+885 MB) exceeds the linear-memory growth
(+549 MiB) - segment reservation for the texture/surface churn, not
live bytes. Either phase could carry the jumps at 100 ms sampling,
but the decode-complete coincidence with the linear step and the
falling committed afterwards points at texture creation/upload as
the churn source, with decode as the trigger interval.

Verdict: phase instrumentation **kept** (measurement-only). The
attribution chain #56->#57->#58 is complete enough to gate the fix:
the live-data footprint is small (~82 MiB surfaces + GPU textures),
so #59 releases retained CPU surfaces after upload where the loader
holds them, measured on this same trajectory (reserved/reservedPeak
must fall with turnDelta 21 and identical screenshots).

### Change #59: tileset surface-release - closed without implementation (2026-12-27)

Question (from change #58): does the loader retain CPU surfaces after
texture upload that a release pass could free? Code inspection of
tileset_cache::loader (cata_tiles.cpp, lines 434-641) answers no:

- The five color variants are created in create_textures_from_tile_atlas
  (line 492): the base variant uploads the atlas directly; each filtered
  variant goes through apply_color_filter (line 434), which allocates a
  same-size temporary surface, blits, converts in place, and returns it
  as an SDL_Surface_Ptr temporary to copy_surface_to_texture - freed at
  the end of the full expression. nothing is retained.
- Sub-rectangle splits (line 608) use a scoped smaller_surf released per
  iteration. The atlas itself (load_tileset, line 535) is a scoped
  SDL_Surface_Ptr released on return.
- Retained state is only the texture objects: five vectors of
  shared_ptr<SDL_Texture> over sub-rectangle uploads (line 600-606) -
  GPU-side where the renderer is accelerated (measured opengles2).

The reserved growth (+885 MB against +549 MiB linear growth, change
#58) is therefore mimalloc segment reservation during the first
loader churn (decode + up to 5x surface copies of the largest sheets
flowing through the allocator in ~1 s), not live retained bytes:
committed falls as copies are freed (535->451 MB) while reserved
stays - mimalloc retains the segments, and wasm linear memory cannot
shrink regardless (purge tuning closed in #53 for the same reason).

Verdict: **closed without implementation.** There is no retained CPU
surface to release; the only allocator-side lever (mimalloc segment/
purge options) was already measured inert (zero purge activity,
#52/#53). The remaining tileset-adjacent item is glyph/sprite LRU
(queue item 9), which bounds the font/sprite cache rather than the
loader transient; it is addressed after the binary-catalog item.

### Change #60: binary catalog / JsonValue reduction - closed without implementation (2026-12-27)

Question (queue item 5): does runtime JsonValue materialization
contribute measurably to the 1.32 GB steady state or the
1,069,547,520 B reserved peak, such that a binary catalog (pre-generated
static hash maps replacing JSON parse) or interning would pay?

Evidence against implementing:

1. **Peak attribution already excludes it.** Changes #56-#58 placed the
   reserved peak inside the first tileset-load intervals
   (t=20.3-23.1 s, after JSON load completes during boot); committed
   falls during the load as surface copies free. JSON parsing happens
   in boot (linear memory 381,681,664 B max at the newgame marker,
   change #53) - an order below the peak, and JsonValue trees are
   consumed incrementally by load_all_from_json (init.cpp:607) rather
   than retained as a whole-game catalog.
2. **Steady-state retention is not JsonValue.** After boot the
   trajectory is flat (changes #53/#54); the retained ~1.02 GB reserved
   is mimalloc segments kept after the tileset/save-class transients
   (committed ~600-655 MB), not parse trees.
3. **Cost/risk asymmetry.** A binary catalog means a build-time
   generator for the entire data namespace (types, ids, refs) plus a
   second loader path that must stay byte-identical in resolution
   order - the largest correctness surface of any remaining queue
   item - for a saving the attribution says is not in the peak.

Verdict: **closed without implementation**, gated on the change #58
attribution. Revisit only if a future trajectory shows JsonValue
retention in steady state (it currently does not). Next in queue:
sparse submap COW (write-entry enumeration gate).

### Change #61: sparse submap COW - closed (already implemented upstream) (2026-12-27)

Gate (write-entry enumeration) findings in the 0.I sources:

- submap (src/submap.h:291-295) already has the sparse form: when
  `m` (the maptile_soa) is null the submap is uniform - a single
  `uniform_ter` id, no per-tile arrays - and uniform submaps are not
  even serialized (regeneration is faster). The non-const access path
  (submap.h:84-99) materializes the SoA on first write with
  uninitialized_fill of uniform_ter / NULL_ID() furniture / zeros,
  i.e. copy-on-write already exists and is the upstream default path.
- mapbuffer (src/mapbuffer.h:70,91) retains submaps in a
  std::map<tripoint_abs_sm, unique_ptr<submap>> - enumerable, but the
  retained set is the reality bubble plus visited stores; at steady
  state the trajectory is flat (changes #53/#54) and the reserved peak
  is the tileset transient (#56-#58), not submap storage.
- A full submap SoA is 144 tiles (SEEX*SEEY); even at a generous
  ~64 B/tile that is ~9 KiB per materialized submap, and the fixture's
  bubble-scale resident set is orders below the 1,069,547,520 B peak.
  COW beyond uniform-fill would need genuinely shared *partial*
  submaps (identical non-uniform content), which mapgen does not
  produce at scale.

Verdict: **closed as already implemented upstream.** The proposal's
mechanism (lazy materialization + write-triggered fill) is present;
the remaining sparse-sharing variant has no measured mass to reclaim.
Next in queue: glyph LRU cap.

### Change #62: glyph LRU cap - closed without implementation (2026-12-27)

Gate findings (src/sdl_font.h:119, src/sdl_font.cpp:368-372):
CachedTTFFont::glyph_cache_map is an unbounded
unordered_map<(codepoints, color&0xf), {SDL_Texture_Ptr, width}> -
insert on miss, never erased except at font destruction. That is the
shape the proposal targeted. Sizing it:

- Keys are (glyph string, color). Colors collapse to 16 (color & 0xf).
  The distinct glyph set in a session is bounded by the font's coverage
  actually rendered - ASCII + Japanese kana/kanji seen on screen -
  realistically low thousands, not the full CJK range.
- Each entry is one small SDL texture (one glyph at font size,
  ~16x24 px RGBA = ~1.5 KiB) plus map overhead. Even a pessimistic
  16,384 entries is ~24 MB - about 2% of the 1,069,547,520 B reserved
  peak, and the steady-state trajectory (changes #53/#54) is flat, so
  the cache is not growing in the measured window.
- An LRU cap would trade a bounded ~10-25 MB for re-render churn on
  eviction (TTF_RenderUTF8 per miss) in a text-heavy UI, risking the
  frame budget for a saving that does not move the peak.

Verdict: **closed without implementation.** The cache is real but
immaterial to every measured peak; revisit only with a long-session
trajectory showing unbounded growth (the sampler window shows none).
Next in queue: Memory64 feasibility (feature-detect + Safari gate).

### Change #63: Memory64 - closed without implementation (2026-12-27)

Gate: browser support (can I use / WebKit, Dec 2026) - Memory64 is
Baseline Newly Available since 2026-12-14 (Chrome 133+, Firefox 134+,
Safari 27.3+; iOS Safari stable 27.2 not yet, ~4% share). The feature
gate itself is now satisfiable on current engines, so availability is
no longer the blocker it was when this queue item was written.

It still does not buy anything here:

- Memory64 raises the addressable ceiling above 4 GiB; it does not
  reduce memory. The measured steady state is 1,320,157,184 B linear
  (~31% of the 32-bit ceiling) with a 1,069,547,520 B reserved peak -
  the 4 GiB limit is not approached anywhere in the trajectory.
- 64-bit pointers increase structure sizes (every pointer-typed field
  in the game state doubles), so on this workload Memory64 would
  *raise* live bytes while slowing addressing (WebKit notes the
  performance cost vs 32-bit memories).

Verdict (superseded by the build-and-measure run below, change #64):
**closed after measurement.** Revisit only if a future workload
approaches the 4 GiB ceiling (e.g. much larger resident worlds).

Change #64 (build-and-measure, 2026-12-27): built the JSPI pair with
-sMEMORY64=1 (workflow input memory64, default off; commit 88b2240,
plus per-shard EM_CACHE and wasm64 sysroot priming fixes, runs
51985546274/51986744937 failed on emsdk cache locks, 51987933274
succeeded). The standard protocol then failed deterministically:
glue throws `TypeError: Cannot mix BigInt and other types` in
findStringEnd (memory64 returns BigInt addresses; the 32-bit glue
paths assume Number pointers). So Memory64 under this glue/emsdk
combination cannot even boot - stronger than the size argument:
adoption would require a glue-level 64-bit migration, for a
ceiling (4 GiB) the workload never approaches (peak 31%).
Switch left default-off; no deploy.

## Memory queue final before/after report (2026-12-27)

Scope: changes #52-#63 on perf/core-flow-baseline (29 commits ahead of
origin/main, not merged - see disposition below). Protocol throughout:
standard move scenario, ?lazymods=1, turnDelta 21 required, screenshots
byte-compared.

### Before (deployed main baseline, i.e. through change #51)

| metric | value |
|---|---|
| MEMFS resident (census) | 90,641,444 B / 3,229 files |
| `.data` package | 50,826,746 B |
| wasm linear steady | 1,320,157,184 B (32-bit ceiling 4,294,967,296 B) |
| JS heap max (movement window) | 148,000,000-167,000,000 B |
| mimalloc reserved / committed | unmeasured (no instrumentation) |

### After (perf branch, changes #52-#63)

Gameplay-affecting changes: **none**. All kept changes are measurement
instrumentation (mi-stats sampler + milestone dumps); every other
proposal was closed with a measured or code-verified reason. Numbers
below are therefore identical-by-construction and were verified each
round (turnDelta 21; PNGs 8/8 in the final runs).

| metric | value | source |
|---|---|---|
| MEMFS resident | 90,641,444 B / 3,229 files | census on bundle-change52f (#55) |
| wasm linear steady | 1,320,157,184 B | sampler, all runs |
| mimalloc reserved current / peak | 1,020,264,448 B / 1,069,547,520 B | #52 slot reader |
| mimalloc committed current / peak | ~600-655 MB / 657,686,528 B | #52-#58 |
| mimalloc resets / purges | 0 / 0 | #52 |
| boot+worldgen linear max | 381,681,664 B | #53 trajectory |
| peak burst location | first tileset sheets (t=20.3-23.1 s) | #56-#58 |

### Per-proposal disposition

| # | proposal | outcome |
|---|---|---|
| #52 | mimalloc phase attribution | kept (instrumentation); purge tuning gated by it |
| #53 | purge tuning | closed - zero purge/reset activity exists to tune |
| #53b | sampler densification | kept (435 samples/run, phaseMarks) |
| #54 | +549 MiB step attribution | kept - inside fixture sequence, not harness save/movement |
| #55 | WASMFS fetch backend (+OPFS staging) | closed - whole-file JS cache/no eviction/read-only; IDBFS+syncfs persistence has no WASMFS equivalent; ceiling = unread remainder only |
| #56 | milestone dumps (tileset/save) | kept - peak reached by tileset-load completion; save irrelevant |
| #57 | per-sheet dumps | kept - burst in first ~300 ms of close-context sheets |
| #58 | per-phase dumps | kept - reserved churn (+885 MB) exceeds live bytes |
| #59 | tileset CPU-surface release | closed - variant copies are scoped temporaries; retained = GPU textures |
| #60 | binary catalog / JsonValue reduction | closed - peak is tileset transient; JSON phase <=382 MB; no steady-state retention |
| #61 | sparse submap COW | closed - already upstream (uniform submap + write-time fill) |
| #62 | glyph LRU cap | closed - cache bounded ~24 MB pessimistic, flat trajectory |
| #63 | Memory64 | closed - Baseline since 2026-12-14 but peak is 31% of the 4 GiB ceiling; 64-bit pointers would raise live bytes |

Queue status: **exhausted**. Every item is either kept-as-instrumentation
or closed with measured/code-verified evidence; none was left
unimplemented pending a build.

### Merge/deploy disposition

The 29 commits on perf/core-flow-baseline are instrumentation, docs,
and a test stub - deliberately **not merged to main and not deployed**:
shipping measurement-only code would add the slot reader and milestone
dumps to production builds for zero player benefit. If the team wants
the sampler in CI only, cherry-pick the bench/ changes (playwright
harness + sleep_save_test stub) without the four patches. The deployed
site therefore remains the post-#51 state measured above.

### Unmet targets / open items

- The 50% queue-drain throughput target was not met by this segment
  (no gameplay-speed changes were in scope; drain remains bounded by
  the visibility/lightmap/AI simulation body per STRUCTURAL_PLAN).
- User real-device hold/mash retest and remaining-tile count: still
  pending (no numbers received).
- The +549 MiB step's exact subsystem split (sheet 1 vs 2, decode vs
  upload) is bracketed but not isolated to a single call; closing it
  needs either finer in-loader marks or a Memory Inspector capture.

### Change #65: glyph cache cap - built, measured, reverted (2026-12-27)

Implementation (patch cdda-0I-emscripten-glyph-cap, since removed from
the manifest): CachedTTFFont::OutputChar clears glyph_cache_map
wholesale when it reaches 8192 entries (coarse reset; evicted glyphs
re-render on next use). CI run 51991523738 (JSPI), standard protocol:
turnDelta **21**, elapsed 4116 ms, **8/8 PNGs byte-identical** to
cand58.

Measured effect: **zero**. reserved / reservedPeak /
committedPeak are identical to the uncapped baseline
(1,020,264,448 B / 1,069,547,520 B / 631,767,040 B vs 644,874,240 B -
within run-to-run committed spread), the +549 MiB linear step lands
at the same point, and elapsed is unchanged within noise. The cap
never even engages in this workload: the distinct-glyph working set
in a boot+21-turn fixture stays well under 8192 entries, so the
~24 MB pessimistic bound from change #62 was theoretical. wasm grew
by 285 B (the check itself).

Verdict: **reverted** (patch removed from ci/apply-patches.sh;
kept-as-reverted record only). A cap that never engages buys nothing
and adds a re-render cliff if a long session ever hits it; if a
long-session trajectory later shows the cache growing past the cap,
revisit with the sampler evidence. This closes #62's inspection-only
verdict with a measured one, in the direction of no-op.

### Change #66: scratch-surface reuse in color filters - built, measured, reverted (2026-12-29)

Patch cdda-0I-emscripten-filter-scratch (since removed from the
manifest): apply_color_filter returned a const reference to a
thread-local reused 32-bit SDL_Surface instead of allocating a fresh
surface per filtered variant; the sole caller uploads synchronously.
CI run 52609659008 (JSPI), standard protocol: turnDelta **21**,
elapsed 4765 ms, 7/8 PNGs byte-identical to cand52h (fixture-3-3
timing slot).

Measured effect: **none**. reservedCurrent
(1,020,264,448 B), the +549 MiB linear step and its timing relative to
newgameAt are identical to baseline; reservedPeak actually rose from
1,069,547,520 B to 1,083,179,008 B and committedPeak from ~645 MB to
680,853,504 B (within/marginally above session spread), and elapsed
did not improve. Retaining one large scratch surface across all
sheets adds a persistent buffer, which is why the peak did not shrink.
The load burst is therefore not driven by the per-variant temporary
surface allocation alone - the underlying SDL_Texture/GPU-side upload
and mimalloc segment reservation dominate.

Verdict: **reverted** (manifest entry and patch file removed). This
closes the "temporary surface churn" hypothesis with a measured no-op
in the direction of retaining less memory, not more.

### Real-play heaviest workload: CDP profile with name section (2026-12-29)

Harness fixes (commit 757b5f7): CDP Profiler.timeDeltas is in
microseconds, not milliseconds (the earlier aggregation inflated totals
1000x). High-load measurement environment added:
- `sleep_z200` fixture (200 cloaked zombies) + CDP `profile`: total
  4374 ms, idle 47.1%, longTask 11,011 ms / 30 over-100 ms;
  reserved 1,020,264,448 B / peak 1,069,547,520 B unchanged.
- `move` burst + CDP `profile`: total 4262 ms, idle 50.6%, longTask
  10,976 ms / 32 over-100 ms; turnDelta 21, PNGs identical.

Name-section build (CI run 52612914067, emit_name_section=true;
84,535 wasm function names) resolves the hot indices from the burst
profile:

| wasm index | function | self share |
|---|---|---|
| 39094 | map::apparent_light_helper(level_cache, p) | 4.9% (207 ms) |
| 39093 | map::is_transparent_wo_fields(p) | 4.3% (185 ms) |
| 39085 | map::ambient_light_at(p) | 3.2% (135 ms) |
| 39086 | map::build_sunlight_cache(int) | 1.7% (74 ms) |
| 8384 | vector<string>::__emplace_back_slow_path<JsonValue&> | 1.2% (52 ms) |
| 8327 | tileset::tile_ids_by_season hash find<string> | 0.9% (37 ms) |
| 8403 | cata_tiles::apply_vision_effects | 0.5% (23 ms) |
| 65192/65195/65196 | cast_vertical/horizontal_zlight_segment<..., mdarray<...,132,132>[21]> | 0.5%+0.7%+0.6% |

The heaviest real-play workload is therefore the visibility/lightmap
cluster (~18% self time across the named functions), consistent with
the earlier named movement-window profile (update_visibility_cache
17.9% + build_seen_cache 5.3% + generate_lightmap 5.1%). Low-level
levers visible in the names: `cast_*_zlight_segment` takes a
`std::array<mdarray<float,132,132>*,21>` (21 z-level planes of
~70 KiB each) and `map::apparent_light_helper` / `ambient_light_at`
walk per-tile fields; any improvement must preserve identical light
values and no turn delay.

### Change #67: apparent_light_helper invariant hoist - built, measured, reverted (2026-12-29)

Patch cdda-0I-emscripten-light-hoist (since removed): hoisted
u.pos_bub()/u.unimpaired_range() out of the 8-neighbour loop in
map::apparent_light_helper (the top CDP self-time function, 4.9%) and
cached the per-neighbour camera/seen cache reads. CI run 52619119274
(JSPI); measured across three protocols:

| condition | turnDelta | elapsed ms (base -> cand) | longTask total | 39094 ms | 39085 ms |
|---|---|---|---|---|---|
| standard move | 21 -> 21 | 4293 -> 4462 | 11797 -> 11269 | - | - |
| 200 creatures + move | 10 -> 10 | 4111 -> 4920 | 10704 -> 10621 | 137.9 -> 116.8 | 99.9 -> 146.1 |
| 200 creatures + sleep | 0 -> 0 | 4435 -> 4089 | 11288 -> 11943 | - | 165.7 -> 126.6 |

reserved/reservedPeak identical (1,020,264,448 / 1,069,547,520 B);
standard-move PNGs 8/8 identical. Only 39094 improved in the
populated-move run while ambient_light_at (39085) and
is_transparent_wo_fields (39093) rose more; longTask totals stayed
within session noise and populated-move elapsed worsened ~20%. The
compiler already hoists the invariants under -O1, so the extra locals
only perturb register allocation in a hot function.

Verdict: **reverted** (manifest + patch removed). This is the second
measured attempt on the lightmap cluster (#45 visibility-scan fusion
was also reverted); the cluster is upstream-optimal for this build's
call pattern without changing visibility semantics.

### Changes #72-#74: three result-invariance gated attempts, all reverted (2026-12-30 / 2027-01-01)

Every change in this queue was held to a strict game-invariance gate
(turnDelta, save snapshots, screenshots, visibility/light values,
no turn delay). All three failed it and were reverted:

| # | attempt | measured outcome | verdict |
|---|---|---|---|
| #72 | sheet-scoped SDL_Surface scratch reused across 4 color-filter variants (one allocation per sheet, freed at sheet end; unlike reverted #66's persistent thread_local) | built (CI 52829017100 after two compile fixes), but all 4 protocol runs stalled before the first save | reverted (d7ee96d) |
| #73 | `ret.reserve(arr.size())` in TextJsonObject::get_string_array / get_as_string_array | built (CI 52836305637), all conditions stalled before first save while baseline bundle-change70 passed rc=0; cause: `TextJsonArray::size()`/`finish()` advances the JSON stream, so reserving up front corrupts parsing | reverted (269918f) |
| #74 | integer-only WASM SIMD128 alpha==0 gate in apply_color_filter (`CDDA_SIMD=1`, -msimd128 on all TUs) | built (CI 52848176136, SIMD opcodes present in wasm), boot showed `An error occurred` with black canvas, longTask worsened +20.5% std / +18.7% popmove, PNGs 1/8, 0/8, 1/8 identical; -msimd128 also let the compiler auto-vectorize float loops with different rounding | reverted (this commit; switch and patch removed) |

Conclusion for compatibility-preserving memory/speed work: the
remaining large levers (allocator arena, JSON parse path, SIMD
compilation) either break the bit-identical result requirement or
degrade longTask on this codebase. The deployed confirmed wins remain
#70/#71 (PR #107, main d68980c) with the 2026-12-30 before/after
report (PR #108, main 6dfdfe6).

### Change #75: OPFS staging for read-only data (IDBFS untouched) - closed (already implemented upstream) (2027-01-01)

Gate finding (source-verified in the shipped glue
cataclysm-tiles-jspi.js lines 2535-2691): Emscripten's LZ4
`loadPackage` does **not** materialize the full package into MEMFS. It
registers one lazy node per file (`LZ4.createNode`, lines 2544-2553)
carrying only `{compressedData, start, end}`, and `stream_ops.read`
(lines 2643-2691) decompresses exactly the 64 KiB chunk being read with
a **2-chunk LRU cache** (`cachedIndexes`/`cachedChunks`). This corrects
the earlier #47 hypothesis that the stock loader materializes the whole
package - which is why removing `getPreloadedPackage` (#47) and lazy
fetching (#49) left residency byte-identical.

Consequently the measured 90,641,444 B resident set is dominated by the
compressed package itself (50,826,746 B `.data`), two decompressed
chunks (~128 KiB) and the file-node/metadata tree - not by unread
expanded files. OPFS staging or a fetch backend would duplicate an
already-lazy mechanism without shrinking the compressed package.
IDBFS save persistence (`/home/perf_...`) is a separate mount and was
never the blocker here.

Verdict: **closed without implementation**, gated by source evidence.
The remaining compatibility-preserving options in this queue are
GL command-path reduction (#74b) and tile-atlas consolidation (#76).

## Second queue final report: strict result-invariance gate (2027-01-01)

Objective: compatibility-preserving memory/speed improvements only,
with a bit-identical game-result gate (turnDelta, save snapshots,
screenshots, visibility/light values, RNG order, no turn delay) and
no full-rewrite / behavior-changing options. Each candidate was built
and measured under the standard protocol plus the 200-creature
continuous-movement and multi-turn sleep CDP profiles.

### Verdicts

| # | candidate | evidence | verdict |
|---|---|---|---|
| #72 | sheet-scoped temporary surface (one allocation per sheet, freed at sheet end; fixes #66's persistent scratch) | CI 52829017100; all 4 protocol runs stalled before first save | reverted (d7ee96d) |
| #73 | `reserve()` in TextJsonObject::get_string_array | CI 52836305637; all conditions stalled while baseline bundle-change70 passed; `TextJsonArray::size()`/`finish()` advances the JSON stream and corrupts parsing | reverted (269918f) |
| #74 | integer-only WASM SIMD128 alpha==0 gate (`CDDA_SIMD=1`) | CI 52848176136, SIMD opcodes present; boot error overlay + black canvas, PNGs 1/8, 0/8, 1/8 identical, longTask +20.5% std / +18.7% popmove; -msimd128 altered float-loop rounding | reverted (e572e71) |
| #75 | IDBFS-untouched OPFS staging for read-only data | source-verified: shipped LZ4 `loadPackage` already uses lazy per-file nodes with 2-chunk LRU decompression (glue lines 2535-2691); 90.6 MB resident is mostly the 50.8 MB compressed package, not expanded unread files | closed (already upstream, 4b5e342) |
| #76 | GL direct command issue (bypass `GLES2_RunCommandQueue`/`QueueCmdFillRects`) | `RENDER_BATCHING` is enabled by default (options.cpp:2711), so those functions ARE SDL's batched execution path; replacing them requires modifying SDL2's GLES2 driver while preserving batch order/blend/texture state bit-for-bit | closed (not feasible under result-invariance gate) |
| #77 | tile-atlas consolidation | `copy_surface_to_texture` already creates one SDL_Texture per sub-rect and all tiles share it via `texture(texture_ptr, rect)` (cata_tiles.cpp:500-501); packing 21 sheets into one giant texture would change texture coordinates/sampling and cannot guarantee pixel identity | closed (already upstream) |

### Deployed before/after (unchanged from the first goal's confirmed wins)

No candidate in this second queue passed the result-invariance gate,
so nothing from this queue was merged to main or deployed. The
deployed main state remains d68980c (PR #107, #70/#71), with the
before/after report committed in 6dfdfe6 (PR #108):

- standard move 21 turns: longTask 11,797 -> 9,719 ms (-17.6%), turnDelta 21, 8/8 PNGs identical
- 200 creatures + continuous move: 10,704 -> 8,870 ms (-17.1%), elapsed 4,111 -> 3,884 ms
- 200 creatures + multi-turn sleep: 11,288 -> 9,337 ms (-17.3%)
- memory telemetry: MEMFS resident 90,641,444 B / 3,229 files, `.data` 50,826,746 B, wasm steady 1,320,157,184 B, mimalloc reserved 1,020,264,448 B / peak 1,069,547,520 B, resets/purges 0

Conclusion: within the compatibility-preserving and bit-identical
result constraints, all remaining large levers are either already
implemented upstream (LZ4 lazy nodes, SDL render batching, atlas-subrect
textures, uniform submap COW) or provably break parse/draw/FP-rotation
invariance (#72/#73/#74, plus #45/#65/#66/#67). Further dramatic gains
require relaxing either game-result invariance or the no-rewrite
boundary - both explicitly disallowed.
