# Adversarial audit — core-flow performance claims

Independent re-examination of `CORE_FLOW_REPORT.md`, the kept patches,
and the shell boot/cache path. Method: 10 audit sets (targets below),
each attacked with 5 patterns — P1 measurement validity, P2 attribution
validity, P3 correctness/equivalence, P4 claim traceability,
P5 concrete failure scenario. Findings are numbered F1… and marked
**fixed** (code/report changed in the same commit series), **recorded**
(accepted risk/limitation, no change), or **sound** (attacked, held).

## S1 — Headline core-flow numbers (boot/worldgen/load/turns)

- P1: Worldgen medians mix FULL_RANDOM scenarios (spawn variance is
  large; the report discloses overlap for safe-zone/phase). **Sound as
  qualified** — every worldgen median in the report carries the
  overlap caveat, and keep decisions rested on mechanism + samples,
  not medians alone.
- P2: Early "no function >2%" renderer attribution was superseded by
  name-section builds; the report marks the supersession. **Sound.**
- P3: n/a (no code). P5: cherry-picked sample could invert safe-zone
  median — attempted with the recorded sample sets; distributions
  overlap in both directions, claim already hedged. **Sound.**
- P4: Boot table (3633→2608ms) is a single-protocol n=3 pair, traced
  to the instrumentation described at the report head. **Sound.**
- Finding F1 (P4, medium, **fixed**): stale sentence "Production
  patches remain the safe-zone rewrite only" contradicted the phase
  counting-sort bullet directly above it. Corrected.

## S2 — Load A/B and the memoization retest

- P1: Rep deltas trend downward with session warmth on both sides
  (baseline 12.435/11.257/10.829s). Pairwise diffs are −0.076/+0.168/
  +0.207s (mixed signs), so the no-gain verdict does not depend on
  the median pairing. **Sound (F11 recorded).**
- P4 (finding F4, medium, **fixed**): the retest bullet claimed
  "identical save"; the two sides actually used different fresh saves
  (basebot vs candbot worlds — identical finalize workload, differing
  save-read portion). Wording corrected; conclusion unchanged.
- P2/P3/P5: memoization key design (func pointer + id + args + base,
  clear on table-size change) was attacked for cross-setup staleness
  (ABA pointer reuse): requires same-address reuse **and** same id/
  args/base after a definition reload in one page session. The patch
  is reverted, production unaffected. **Recorded.**

## S3 — Safe-zone scan patch (`overmap-safe-zone-scan`)

- P3 (finding F8, low, **recorded**): `safe_at_worldgen` only grows
  (emplace in place_special, overmap.cpp:7260-7262; no erase anywhere
  in upstream). If a safe special's tile is later overwritten by a
  non-safe placement, the set-based check blocks placements the
  upstream placements-based check would allow (conservative
  direction only). This matches upstream's own spawn_mon_group use
  of the same set (overmap.cpp:7911), so the patch is consistent
  with the engine's existing semantics.
- P3: post-load, the set is empty (no repopulation in load path) —
  but all `can_place_special` callers are worldgen-time
  (overmap.cpp:4984, 6218, 7140, 7237), and upstream's own
  spawn_mon_group check has the same post-load property. **Sound.**
- P5: box/z-level edges re-derived from upstream (L7189-7199 vs
  patch lo/hi + `loc.z() == p.z()`): identical sets. Iteration order
  of `safe_at_worldgen` is irrelevant (existence check; the first
  in-box match returns false immediately, no break needed), and the
  overlapping-overmap enumeration covers exactly the box's overmaps
  (om_min..om_max inclusive on both axes). **Sound.**

## S4 — Phase counting-sort patch (`mapgen-phase-counting-sort`)

- P3 (finding F7, low, **recorded**): the counting loop indexes
  `offsets[phase+1]`; a piece returning `mapgen_phase::last` would
  overflow both the count array and the output in release builds
  (cata_assert only guards the second loop). Verified unreachable at
  the pinned upstream rev: zero `mapgen_phase::last` returns in
  upstream src/mapgen.cpp (all 12 `phase()` bodies return concrete
  enumerators; jmapgen_setmap::phase switch likewise). Residual risk
  only if the pinned 0.I branch moves and adds such a return —
  apply-patches grep assertions would not catch that. Accepted.
- P5: stability — counting sort by bucket offsets preserves input
  order within each phase, identical to stable_sort on the same key.
  **Sound.**

## S5 — SDL framebuffer-check removal (`ci/remove-sdl-fbo-check.sh`)

- P3 (finding F12, low, **recorded**): replacing the status call with
  the COMPLETE constant also suppresses SDL's error return path; on
  a genuinely incomplete FBO (context loss etc.) rendering now fails
  silently instead of logging. The FBO is SDL-created with fixed
  format/size, and CDDA ignores the SetRenderTarget result, so the
  observable difference is confined to an already-broken GL state.
- P4: the script comment's "~14% of busy samples" is approximate
  relative to the report's counted 439 samples; not load-bearing.
  **Recorded.**
- P1/P2: CFB 439→0 on the identical 200-wait protocol is a direct
  sample count, not a percentage extrapolation. **Sound.**

## S6 — Asset cache commit / ETag / gzip paths

- P3 (finding F5, low, **fixed**): `commitAssetCacheBatch`'s finally
  cleared the whole pending-writes map, which would silently drop
  writes staged by a subsequent boot while a commit was in flight
  (cache miss only; snapshot integrity unaffected). Fixed to delete
  only the consumed snapshot entries (identity-compared by body).
  `bench/asset_loader_test.js` PASS after the fix.
- P3: ETag variant mixing — a `.gz` ETag sent to the raw URL (after a
  `.gz` fetch failure) can never 304, degrading to re-download +
  recommit per boot. Correctness unaffected (200 path), efficiency
  only. **Recorded.**
- P5: concurrent-boot pointer regression (slower older commit
  activating last) can only select an older *complete* bucket — the
  snapshot design bounds damage to staleness, never mixing. **Sound.**
- P1: warm-path durations with the ETag-less server are recorded
  under S8, not here. **Sound.**

## S7 — JSPI selection and fallback

- P3/P5 (finding F6, medium, **recorded**): selection is capability-
  only (`WebAssembly.promising` exists). If JSPI instantiation or
  execution itself fails, retries stay on the JSPI pair
  (boot.js:150-172, asset-cache.js instantiateCachedWasm retry) —
  there is no cross-backend fallback, and Cache Storage persistence
  makes the failure sticky across reloads. Likelihood is low
  (promising ships only with working JSPI in current browsers);
  a sessionStorage force-Asyncify + reload guard is the recommended
  follow-up. Report bottleneck item 6 now states this explicitly.
- P4: "available in both selections" verification covered selection
  and fallback-on-missing-promising, not runtime failure. Wording
  qualified by the F6 note. **Recorded.**

## S8 — Warm-boot correction (4082ms → 814ms)

- P1: root cause verified by reading the local server
  (`srv.cjs` sent no ETag, always 200): the original 4082ms median
  measured full re-download+decompress+recommit per boot, not the
  warm path. With an ETag-correct server the instrumented warm
  boots are 814/787/889ms (conditional GETs 4–6ms, commit 0ms).
  **Sound after correction.**
- P4 (finding F2, medium, **fixed**): bottleneck item 7 still cited
  the superseded 4082ms figure. Updated to 814ms.
- P4 (finding F3, low, **fixed**): the original warm bullet was not
  marked superseded at its point of reading. Heading now carries
  the marker; the correction bullet remains below it.

## S9 — Zoo strict A/B (JSPI vs Asyncify turns)

- P1: same-save, same-protocol, clock-verified turn counts
  (JSPI 200/200 at 8:03:20; Asyncify ~141/200 at 8:02:21 in-window).
  **Sound.** The earlier crawler zoo and this zombie zoo are kept
  as separate measurements in the report, not conflated. **Sound.**
- P2 (finding F10, low, **fixed**): the Asyncify glue share (23.6%)
  is a lower bound — in-function unwinding overhead attributes to
  game functions. Caveat added to the report bullet.
- P2: JSPI top entries (31373 7.7%, 31372 7.3%) come from the
  debug-revealed-map zoo; S10 re-measured under normal conditions.
  **Sound as qualified.**
- P3/P5: forcing Asyncify via `delete WebAssembly.promising` init
  script only affects the measurement page's asset selection; the
  save file is backend-agnostic and was restored by reload +
  Save&Quit/export protocol between runs. **Sound.**

## S10 — Names-build identification + reverted-experiments ledger

- P2 (finding F9, low, **recorded**): the identification window was
  death-truncated at ~96 turns (clock 8:01:36); percentages carry
  ±~0.7pt sampling noise at n=1263 busy samples. Disclosed in the
  report bullet; the no-patch decision also rests on both leaders
  already being the optimized paths (zone-memoized flood fill;
  fast-fill sunlight cache), verified in upstream source.
- P4: every reverted experiment in the report traces to a revert
  commit with matching subject (emmalloc 3a236a4, memoization
  528fae1 + retest 9215bc4, flat counting 985207f, atlas bad0494) —
  verified via `git log`. **Sound.**
- P4: patch directory ↔ `ci/apply-patches.sh` list ↔
  `PATCH_OWNERSHIP.md` rows enumerate the same 19 patches in the
  same order. **Sound.**
- P1: the retest's "deterministic" load claim is relative (finalize
  work identical; save-read differs) — wording fixed under F4.

## Addendum — traceability pass over quoted figures (F13–F20)

A second solo pass attacked every quoted number for provenance
(build, patch state, sample count, scenario). Dispositions:

- F13 (P4, high, **fixed**): the phase-sort and flat-counting bullets
  quote the same warm samples (12.676/12.865s) on opposite sides of
  their comparisons. Errata added to the phase bullet: labeling in
  the original notes is ambiguous; the keep rests on the mechanism.
- F14 (P4, high, **fixed**): bottleneck items 4–5 quoted Asyncify-era
  single figures (4.61/44.25/28.03/14.19s) as current. Re-tagged by
  era with current shipped-build figures.
- F15 (P1, medium, **fixed**): the −1025ms boot gain exceeds the
  ~0.4–0.6s mechanism bound and the A/B order was not interleaved.
  The remainder is now marked unattributed.
- F16 (P1, medium, **fixed**): window brackets had no defined epoch
  and the downloads figure contradicted them. Epoch defined
  (ms from navigation start); downloads figure restated as the sum
  of per-asset spans fetched in parallel.
- F17 (P1, medium, **fixed**): safe-zone median comparator set was
  never enumerated. Claim downgraded to mechanism + directional
  medians (see S3 for the equivalence verdict).
- F18 (P1, medium, **fixed**): "~71ms CPU per turn" included
  per-frame render cost in the window delta. Reworded.
- F19 (P1, medium, **fixed**): SDL −40% comparator run's
  save/scenario was not recorded. Scoped to the direct CFB marker.
- F20 (P1, medium, **fixed**): protocol header promised n=3 for all
  conditions; most later checks are n=1/n=2. Header now states
  one-off checks are labeled samples. Related: the measurement
  harness itself (ad-hoc CDP wrappers) was never committed — raw
  marks are not re-derivable from the repo; recorded here and in
  the report header.
