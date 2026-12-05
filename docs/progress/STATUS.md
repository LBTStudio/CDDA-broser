# Architecture Entropy Reduction — Progress

## Scope
- Repo: `C:\Users\hanap\Documents\GitHub\CDDA-broser-arch`
- Branch: `arch/entropy-reduction-baseline`
- Base: `main@edadcc9` (CDDA-broser browser build kit)
- Goal: systematic architecture entropy reduction, standardization, modular decoupling, complexity management.

## Baseline (2026-12-01)
- Worktree created from clean HEAD; original repo dirty changes preserved outside this worktree.
- No project-native `npm test`; verification baseline is script/syntax checks + targeted bench tests + workflow/script static checks (see Verification section).
- Initial audit captured in `docs/architecture/baseline-audit.json` and `docs/architecture/CURRENT_STATE.md`.

## Verification Baseline
| Check | Command | Result | Notes |
|---|---|---|---|
| Shell syntax | `bash -n ci/*.sh bench/run-all.sh scripts/build-local.sh` | PASS | via Git Bash |
| Python syntax/compile | `python -m py_compile` / ast parse for `bench/*.py` | PASS | 4 files |
| JS syntax/check | `node --check bench/*.js` | PASS | 9 files; no `.mjs` in bench |
| Bench unit tests (native) | `python bench/input_utf8_test.py <patched-src>` etc. | NOT RUN | require patched CDDA source checkout / browser; baseline recorded as unavailable locally |
| Workflow/manual diff | static diff | RECORDED | `manual/build-and-release.yml` missing JSPI/runtime_backend additions present in workflow |
| `run_verification` | tool | **FAIL (external)** | Root cause confirmed 2026-12-02: `opencode-control-plane/ocp/scripts/tests-resonance-regression.mjs` lines 93/106/109 call `sellOnlyCandidates(p)`, but `resonance-profit-ui/resonance-profit-single.html` now defines `computeSellOnlyCandidates` (line 1669) after its rename. 3 of 8 assertions throw `sellOnlyCandidates is not defined`. This also breaks the gate's own sabotage self-audit (baseline must be green), so the harness reports a second, cascading failure. Nothing in CDDA-broser touches either repo. Fix belongs in OCP: rename the four call sites to `computeSellOnlyCandidates`. Repo-local `verify-static` (56 checks) + `bench/run-tests.sh` remain the direct baseline. |
| Static architecture guards | `node scripts/verify-static.mjs` | PASS | 54 checks; each guard has an injected-violation test recorded in its round. |

## Rounds

### Round 0 — Baseline mapping
- Status: done
- Deliverables: current-state map, dependency/ownership observations, duplication/deviation inventory, task pool, ADR index.
- Commit: `7e8133f`

### Round 1 — Repo-local static verification entrypoint (T3)
- Status: done
- Change: added `scripts/verify-static.mjs` (bash -n for ci/scripts/bench run-all; python py_compile for bench/*.py; node --check for bench/*.js/*.mjs). Windows-aware Git Bash discovery.
- Verification: `node scripts/verify-static.mjs` → PASS (27 checks). `run_verification` → PASS.
- Guard: script itself is the baseline guard; future rounds should run it before commit.

### Round 2 — Manual workflow SSOT sync (T2)
- Status: done
- Change: synced `manual/build-and-release.yml` from `.github/workflows/build-and-release.yml`; added `scripts/sync-manual-workflow.mjs`; extended `scripts/verify-static.mjs` with workflow/manual drift guard.
- Verification: `node scripts/sync-manual-workflow.mjs`, `node scripts/verify-static.mjs` → PASS (28 checks).
- Guard: `verify-static` fails on workflow/manual drift.

### Round 3 — dist/shell SSOT (T1)
- Status: done
- Change: defined `shell/` as SSOT for browser shell assets; synced `dist/index.html` to current shell; added `scripts/sync-dist.mjs`, `dist/README.md`, and verify-static guard for index/favicon/font parity.
- Verification: `node scripts/sync-dist.mjs`, `node scripts/verify-static.mjs` → PASS (31 checks).
- Guard: `verify-static` fails when `dist/*` drifts from `shell/*`.

### Round 4 — Beginner guide SSOT (T6)
- Status: done
- Change: kept `docs/BEGINNER_GUIDE.md` as canonical; replaced root `README-はじめにお読みください.md` duplicate body with pointer; added verify-static guard.
- Verification: `node scripts/verify-static.mjs` → PASS (32 checks).
- Guard: `verify-static` fails if pointer file is missing or no longer points to canonical guide.

### Round 5 — CI/local build alignment (T4 partial, T5)
- Status: done
- Change: extracted repeated JSPI SDL priming into `ci/prime-jspi-sdl.sh` and rewired workflow/manual; aligned `scripts/build-local.sh` with CI contract (patch apply, tune-makefile, make-args, profile-aware shell copy).
- Verification: `bash -n ci/prime-jspi-sdl.sh scripts/build-local.sh`, `node scripts/sync-manual-workflow.mjs`, `node scripts/verify-static.mjs` → PASS (33 checks).
- Guard: verify-static covers new shell script; workflow/manual parity guard remains.
- Follow-up: remaining T4 duplication (tune-makefile/install/binaryen/checkout patterns) can be extracted via composite actions in a dedicated round after YAML/action smoke strategy is chosen.

### Round 6 — CI setup script extraction (T4 continued)
- Status: done (partial)
- Change: extracted `ci/free-disk.sh` and `ci/configure-ccache.sh`; replaced duplicated workflow blocks; synced manual workflow.
- Verification: `bash -n ci/free-disk.sh ci/configure-ccache.sh`, `node scripts/sync-manual-workflow.mjs`, `node scripts/verify-static.mjs` → PASS (35 checks).
- Guard: verify-static covers scripts; workflow/manual parity guard remains.

### Round 7 — Workflow composite-action extraction (T4 continued)
- Status: done (partial)
- Change: added `.github/actions/prepare-cdda-source` (checkout/apply patches/optional tune-makefile) and `.github/actions/setup-toolchain` (setup-emsdk + JSPI prime + conditional Binaryen swap); migrated plan/compile/data/link in workflow and synced manual.
- Verification: `node scripts/sync-manual-workflow.mjs`, `node scripts/verify-static.mjs` → PASS (35 checks), js-yaml parse → OK for workflow/manual/action YAML (jobs/steps/composite steps validated).
- Guard: workflow/manual parity guard; action YAML parse check recorded. Remaining T4: install/ccache/cache/install-deps patterns still duplicated.

### Round 8 — Bundle/site staging extraction (T4 continued)
- Status: done (partial)
- Change: extracted `ci/stage-site.sh` to own shell index replacement, required-file validation, and site staging; replaced inline workflow bundle steps; synced manual workflow.
- Verification: `bash -n ci/stage-site.sh`, `node scripts/sync-manual-workflow.mjs`, `node scripts/verify-static.mjs` → PASS (36 checks), js-yaml parse OK.
- Guard: verify-static covers script syntax; workflow/manual parity guard remains.

### Round 9 — Shell monolith extraction (T7)
- Status: done
- Change: split `shell/index.html` inline `<style>`/main `<script>` into `shell/shell.css` and `shell/shell.js`; kept loader order (external deps -> module hooks in shell.js deferred -> wasm loader); updated `ci/stage-site.sh` to copy/validate extracted assets; extended dist sync/verify guards to cover shell.css/js.
- Verification: `node scripts/sync-dist.mjs`, `bash -n ci/stage-site.sh`, `node scripts/verify-static.mjs` → PASS (37 checks). `run_verification` → PASS.
- Guard: `verify-static` enforces dist/shell parity for css/js; `stage-site.sh` validates staged shell assets and required hooks.

### Round 10 — ccache setup composite action (T4 completion)
- Status: done
- Change: added `.github/actions/ccache-setup` (install ccache → restore cache → configure) and migrated the `compile` and `link` jobs, which each had a byte-identical install + restore + configure triad that differed only in cache keys. Deleted both inlined triads; `data` keeps its own `gettext jq` install (different dependency set, not duplication).
- Verification: `node scripts/sync-manual-workflow.mjs`, `node scripts/verify-static.mjs` → PASS (49 checks); js-yaml parse OK for workflow/manual/actions (`compile` steps 10→8, `link` steps 14→12).
- Guard: `verify-static` `checkLocalActionRefs` fails when a `uses: ./…` target has no `action.yml`.

### Round 11 — Config and patch ownership SSOT with enforcement
- Status: done
- Change: added `docs/architecture/CONFIG_OWNERSHIP.md` (one owner per config key, including the shell↔C++ bridge names) and `docs/architecture/PATCH_OWNERSHIP.md` (apply order, per-patch responsibility, shared-file overlap, order invariants, Deletion Test verdicts). Both are machine-enforced rather than prose-only.
- Guard: `verify-static` gained `checkConfigOwnership` (every `CDDA_*` in `ci/`, `scripts/`, `shell/`, `.github/` must be declared; declared owner path must exist and still mention the key), plus `checkPatchManifest` extensions (manifest↔disk parity in both directions, no duplicates) and order-invariant enforcement parsed from `PATCH_OWNERSHIP.md`.
- Negative tests (fixtures injected then reverted; all failed closed): undeclared config key → FAIL; stale owner path → FAIL; owner no longer mentions key → FAIL; patch dropped from manifest → FAIL; orphan patch on disk → FAIL; `input-queue` moved before `activity-and-ime` → FAIL; undeclared `env.`/`inputs.` expression → FAIL.
- Verification: `node scripts/verify-static.mjs` → PASS (51 checks), `node bench/asset_loader_test.js` → PASS, `node bench/ime_bridge_test.js` → PASS.
- Gate note: `run_verification` returned FAIL on 2026-12-02 from an **unrelated repository** — `resonance-profit-ui` renamed its helper to `computeSellOnlyCandidates` while `opencode-control-plane/ocp/scripts/tests-resonance-regression.mjs` still asserts `sellOnlyCandidates` (3 failures). CDDA-broser changes cannot affect this suite; recorded rather than worked around.

### Round 14 — Aggregate entrypoint for the runnable test tier
- Status: done
- Change (T13): verification had two tiers but one entrypoint. `bench/run-all.sh` covers the `*.c` measurement benches (emsdk + Chromium); the nine `*_test.{js,py}` suites — including the two that need nothing but Node — had to be invoked by name, so in practice they were run ad hoc or not at all. Added `bench/run-tests.sh`, which runs the runnable tier and prints `SKIP  <case>  (reason)` for everything it cannot run, so "not run" is never displayed as "passed".
- Verification: `bash bench/run-tests.sh` → PASS 2 / FAIL 0 / SKIP 8 locally. Failure path exercised by injecting `throw new Error(...)` into `ime_bridge_test.js`: the run reported `PASS 1 / FAIL 1 / SKIP 8` and exited 1; restoring the file returned exit 0.
- Guard: `checkBash` no longer hardcodes `bench/run-all.sh`; it now syntax-checks every `bench/*.sh`, so a new bench script cannot enter the tree unchecked. Verified by appending `if then broken` to `run-tests.sh` → `verify-static` FAILs with the bash syntax error.
- Also: `docs/architecture/CURRENT_STATE.md` was rewritten in this round from a stale baseline into a live ownership map, with `checkArchitectureMapPaths` failing when it names a path that no longer exists (negative tests: stale name, vacuous map, real on-disk rename — 3/3 caught). `docs/ARCHITECTURE.md` now states the division: it explains *how/why*, `CURRENT_STATE.md` answers *who owns what*.

### Round 13 — One bench console runner
- Status: done
- Change (T12): `bench/run-bench.js` and `bench/run-bench-all.js` were the same 21-line Playwright runner whose only difference was the console handler; `bench/run-all.sh` — the only production caller — used the second one, so the runner the README documented was the one nothing executed. Added `--all` to `run-bench.js`, migrated both `run-all.sh` call sites, deleted `run-bench-all.js`, and updated `bench/README.md`.
- Verification: exercised the real code paths against a stubbed `playwright-core` (the dependency is not installed locally, before or after this change) — filtered output, `--all` output, timeout with the last-lines dump, timeout under `--all`, and the missing-argument usage path all match the previous behaviour. `node --check` and `bash -n bench/run-all.sh` pass.
- Guard: `verify-static` `checkBenchRunnerSingle` fails when more than one `bench/run-bench*.js` exists or when `run-all.sh` references a deleted runner. Negative tests: resurrecting the duplicate → FAIL; pointing `run-all.sh` at `run-bench-all.js` → FAIL (2/2).

### Round 43 — Merge assessment: origin/main diverged 112 commits; merge is a semantic port, planned as T34
- Status: done (assessment + jspi validation); the merge itself is NOT started — starting it without the phased plan below would risk exactly the silent boot/cache regressions the guards exist to prevent
- Divergence measured (`git fetch` + diff inventories): origin/main is +112 commits / 92 files since `edadcc9`. Both-sides-changed files (conflict set): `.github/workflows/build-and-release.yml`, `bench/{asset_loader_test,idbfs_sync_test,ime_bridge_test,run-all}`, `ci/apply-patches.sh`, `docs/ARCHITECTURE.md`, `manual/build-and-release.yml`, `scripts/build-local.sh`, `shell/index.html`. Their shell stayed a monolith and evolved semantically (773→1779 inline lines, 22 hunks): atomic asset-bundle cache v3 replacing our v1 bucket model, cached Blob-URL script loading, vendor JSZip/FileSaver with offline precache (new `shell/vendor/`), renderer-mode + activity-speed selects, profile Web Lock + reject-not-strip sanitize, storage-protection state machine (`CDDA_ON_STORAGE_PERSIST`, `cddaFilesystemReady`, `cdda_persistence_pending`), ZIP-bomb-hardened mod installer (~380 lines), IME `commitOffset`. Their patch set grew 10→19 (9 new patches; `world-yield`/`runtime-efficiency` modified). `prepare-data.sh`/`prepare-bundle.sh` are unchanged on main (lazy packs remain only in the dirty checkout's uncommitted WIP, untouched throughout).
- Why not textual merge: adopting either side wholesale loses the other's features (ours: 8-file split + guards + SSOTs; theirs: the features above). The merge is therefore a port, phased as T34: (1) non-shell conflicts + patch-manifest union (our `init-yield` merge retained, their 9 patches at their positions, sparse-tree apply validation); (2) adopt their inline shell as the new baseline and re-split into the same eight domain files; (3) adapt guards to the bundle-v3 naming scheme (new cache-name SSOT) and vendor deployment (stage-site/build-local/workflow); (4) vm tests + Chromium per domain, CI O2 + jspi; (5) fast-forward push to main (remote-only; the dirty main checkout's working tree is never touched by any step).
- jspi backend validated: dispatch on this branch (`runtime_backend=jspi`, emsdk 4.0.15, `link_opt=O2`, `deploy_pages=false`) run 47539106551 completed **success** — all jobs green. Both backends are now proven at O2 on this branch.
- Docs: D-034/T34 opened for the merge; this entry is the inventory the merge executes against.

### Round 42 — First patch consolidation (loader+mod-finalize → init-yield), O2-validated on CI
- Status: done (one group consolidated and compile-validated; merge to main pending the main checkout's uncommitted WIP — see below)
- Consolidation: `loader-yield` + `mod-finalize-yield` (consecutive manifesto positions, both only `src/init.cpp`, one concern) merged into `cdda-0I-emscripten-init-yield.patch` generated as the combined diff on a pristine 0.I tree. Proven before committing: the final tree after the merged patch plus the remaining seven patches is **byte-identical** to the original ten-patch result (114771-byte diffs hash-equal), and re-running the repo's updated `ci/apply-patches.sh` (now 9 patches) on a pristine tree reproduces that identical tree with all post-patch greps passing. `PATCH_OWNERSHIP.md` updated (order table 10→9, init.cpp overlap row, Deletion Test verdict, blocked-work note recording why the four-patch `sdltiles.cpp` group is deliberately not merged: separated responsibilities whose layering the invariants express, ~133 KB review surface).
- CI: production-equivalent dispatch on the merged commit (`link_opt=O2`, `runtime_backend=asyncify`, `deploy_pages=false`, shards=8) — run 47537276860 completed **success**: plan ✓, data ✓, all 8 compile shards ✓, link (O2) ✓, bundle ✓, deploy skipped as dispatched. (The pre-merge O2 run 47536871154 was cancelled once its plan+data jobs had passed, in favour of this merged-state run; the earlier O1 run 47535196201 remains the first full compile proof.)
- Merge to main: NOT done, deliberately. The main checkout (`CDDA-broser`) carries uncommitted WIP on the same files this branch rewrites (`ci/apply-patches.sh`, `ci/prepare-data.sh`, `ci/prepare-bundle.sh`, workflow, `shell/index.html` modified; `shell/lazydata.js` + lazy-data patch untracked). Moving the `main` ref would put that worktree's HEAD under its dirty files and endanger the WIP on its next checkout/pull. The branch is pushed and CI-validated; merging needs the WIP committed or stashed first (its owner's call), after which a fast-forward/PR merge is mechanical.

### Round 41 — Compile-level validation completed on CI run 47535196201 (all jobs success)
- Status: done (compile-level acceptance evidence closed; patch merging itself remains a future, now-unblocked task)
- Result: the Round 40 dispatch completed with conclusion **success** — plan job (verify-static, 92 checks) ✓, data job (`prepare-data.sh` executed for real: file_packager produced the .data bundle) ✓, all 8 compile shards ✓ (patched Cataclysm-DDA 0.I compiles under emsdk 3.1.51 / asyncify), link job ✓ (Binaryen swap + link at O1), bundle job ✓ (`prepare-bundle.sh` + `ci/stage-site.sh` staged the site with all eight shell scripts), Deploy to GitHub Pages **skipped** as dispatched (`deploy_pages=false`). This closes the compile-level validation gap recorded since Round 38: the current patch set is proven to apply (Round 38, real tree), pass its post-patch greps, run the node test tiers, compile across all shards, link, and stage.
- Honest remaining boundaries: patch *merging* (combining patch files into fewer) is still not attempted — it is now technically unblocked (a compile oracle exists via CI dispatch) but remains its own task (T8). Local execution of `prepare-data.sh` and the python g++/emcc test tiers is still impossible on this machine (no emsdk/g++); their execution proof is the CI data/compile jobs above. `dist/` and `manual/` deletion remain product decisions.
- Docs: T8/D-007 updated to the new state.

### Round 40 — D-029 disposition by deletion; branch pushed and CI dispatched for compile-level validation
- Status: done (disposition + push/dispatch); compile validation completes with the CI run, recorded by its result rather than pre-claimed here
- `bench/yield_input_latency.c` deleted (`95e3917`, guard exception emptied `bcbb5f7`, D-029/T29 closed): never wired into any runner or FACTS entry since ccfcdea, its measurement axis covered by the wired yield/input-queue benches, raw log retained, source recoverable from git history. `checkBenchTierAccounting` now has zero exceptions (20 sources accounted).
- Branch `arch/entropy-reduction-baseline` pushed to origin (84 commits over `edadcc9`). The build workflow is manual-only (`workflow_dispatch`), so it was dispatched explicitly on this ref: run 47535196201, `deploy_pages=false` (production Pages untouched), `link_opt=O1` (compile/link smoke), `shards=8`, `runtime_backend=asyncify` (emsdk 3.1.51).
- Early signal: the `plan` job — which runs `node scripts/verify-static.mjs` — completed **success** on GitHub runners. Data job (prepare-data.sh) and the eight compile shards were in progress at recording time; their completion is the compile-level validation that was blocked locally (no emsdk/g++ on this machine). Local evidence remains: 92-check guard suite, 27/27 negative harness, bench PASS 3 / FAIL 0 / SKIP 8, patch apply-order + idbfs_sync 12/12 on a real 0.I tree (Round 38).

### Round 39 — Runnable negative-test harness (T33): every guard re-proven fail-closed on demand
- Status: done
- Change: `scripts/verify-negative-tests.mjs` replays one trapped violation per guard against the real `scripts/verify-static.mjs` — backup → mutate → expect exit 1 naming the expected evidence → restore — and finally asserts the restored tree is green. Coverage is self-enforcing: the harness parses the defined guard list out of `verify-static.mjs` and fails if any guard lacks a case or has a duplicate. Wired into `bench/run-tests.sh` as a third runnable case (PASS count 2 → 3).
- Cases (27/27 PASS on first full run after harness fixes): per-guard mutations spanning syntax tiers, dist/manual drift, pointer retarget, script-order swap, storage/profile/asset SSOT literals, composite-action and local-action refs, workflow env/script paths, config-key declaration (both directions exercised across cases), upstream-ref drift, precondition user-count floor, single-runner, architecture-map ghost guard, ADR index, layering, bridge-grep removal, self-directory `$0`, bench tier accounting (unlisted test file), patch overlap row deletion, CI-enforcement removal, patch manifest removal.
- Harness bugs found and fixed during development (recorded because they are the failure class this harness exists for): dist-sync path construction (`dist/shell/boot.js`), CRLF-sensitive anchors, a pointer mutation that only replaced the first of two mentions, and self-pollution — the harness's own probe key literals (`CDDA_PROBE_NEWKEY`, `CDDA_UPSTREAM_REFF`) tripped `checkConfigOwnership`'s scan of `scripts/`, so probe names are now assembled from parts. A `checkWorkflowScriptPaths` case also moved to `prepare-cdda-source/action.yml`, where the `apply-patches.sh` reference actually lives.
- Verification: harness 27/27 with restored tree green; `bash bench/run-tests.sh` → PASS 3 / FAIL 0 / SKIP 8; `verify-static` PASS (92 checks).
- CURRENT_STATE §5 wording updated (the harness now exists and is the executable proof; STATUS.md per-round records remain the historical log).

### Round 38 — Patch set validated against a real 0.I tree; one malformed patch repaired
- Status: done (apply-level validation; compile-level still blocked on emsdk)
- Method: sparse clone (`--depth 1 --filter=blob:none --sparse`, `src/` only — patches touch nothing else) of upstream tag `0.I` (27939e2) into the temp dir, then the real `ci/apply-patches.sh` against `patches/`.
- Finding: the seventh patch (idbfs-debounce) is malformed in the committed blob — four in-hunk blank context lines are empty instead of a single space, so `git apply` rejects it ("corrupt patch at line 6"). Identical blob at base `edadcc9`; the other nine patches carry the space and apply. Repaired mechanically (hunk-aware scan of all 10 patches; only this file had defects) — content lines unchanged, canonical unified-diff form.
- Result: after repair, all 10 patches apply in manifest order on the pristine 0.I tree and the script's post-patch grep verifications pass; execution stops only at its python3 steps (local Git Bash has no `python3`/`g++`; with a shim it next stops on cp932 decode / missing g++ — environmental, recorded honestly).
- First execution of a previously blocked test: `node bench/idbfs_sync_test.js <patched tree>` → **12/12 scenarios PASS**, including the Round 36 persistence.js slice case. asset-loader/IME suites pass as before; `verify-static` PASS (92 checks) after the patch repair.
- Not validated (unchanged boundary): C++ compilation and patch merging (needs emsdk), `prepare-data.sh` (needs emsdk file_packager), the three python g++ tiers. T8/D-007 updated: apply-order is now proven on the real tree; compile-level merge safety remains the blocked remainder.
- Note: trailing-whitespace warnings during apply are the local CRLF checkout of patch files (index blobs are LF); not present on Linux CI.

### Round 37 — Independent review of Rounds 0–36: one false alarm, one dead local build, four unenforced invariants
- Status: done (review-driven fixes; emsdk/D-029 items unchanged and still blocked)
- Method: independent read-only reviewer subagent over `edadcc9..HEAD` (reconstructed the diff via reflog/index + file comparison), followed by first-hand verification of every finding against git objects before acting.
- HIGH (false alarm, proven): the reviewer reported the branch silently deleted a live lazy data-pack feature. Verification: `git ls-tree edadcc9` shows no `shell/lazydata.js`, 10 patches with no lazy-data entry, and no pack split in `ci/prepare-data.sh` — the feature exists only as **uncommitted work in the main checkout** (untracked `shell/lazydata.js` + lazy-data patch atop a dirty tree), which the reviewer mistook for the base. This branch never contained it; nothing was removed. Recorded here so the claim does not resurface.
- HIGH (real, fixed): `scripts/build-local.sh` still copied only `index.html`/`shell.css`/`shell.js` — local builds would ship a page whose other seven scripts 404 (dead site), missed by every split round because no guard covered that consumer. Fixed with a `shell/*.js` glob copy; `checkShellContract` now asserts both `build-local.sh` and `ci/stage-site.sh` copy every script `index.html` loads.
- MEDIUM (fixed): script load order was load-bearing but unenforced (comment-only). `checkShellContract` now asserts the exact relative sequence; shell scripts are syntax-checked per file (`checkNode` extended) and parsed as one concatenated shared scope via `vm.Script` (duplicate lexical declarations across files now fail statically, the browser-only failure class); HTML-applied classes are checked against `shell.css` (Font Awesome `fa-*` exempt).
- LOW (fixed): `checkShellStorageKeys` now scans every `shell/*.js` (was 5 of 8 files — its own comment still said "both"); `checkVerifyStaticInCi` delimits the plan job by the next job header generically instead of the hardcoded `compile:` name; `stage-site.sh`'s copy loop is now unconditional (fail at copy under `set -e`, not at a later conditional check) and its stale "only places shell code lives" comment corrected; `CURRENT_STATE.md` §5 no longer claims a stale check count or a runnable negative-test harness (recorded per-round injections only — harness itself is T33).
- Verification: `verify-static` PASS (92 checks); asset-loader/IME suites and `run-tests.sh` PASS 2 / FAIL 0 / SKIP 8 unchanged; Chromium load re-verified (full eight-script order, profile screen). `stage-site.sh` synthetic bundle still exits 0 staged / 1 when a script is absent (now at the copy step).
- Negative tests 4/4: swapped script tags → FAIL (order); duplicate `const canvas` across files → FAIL (shared-scope parse); stale `build-local.sh` copy list → FAIL; cache-name literal in `mod-installer.js` → FAIL (storage scan breadth).
- Still blocked, unchanged: patch merge/reorder verification and D-029/T29 need an emsdk + patched-CDDa build environment (none present locally: no `EMSDK`, no `emcc`/`em++`, no upstream checkout); `prepare-data.sh`/`idbfs_sync_test.js` execution likewise. Push remains held pending that environment (or a CI run as its substitute).

### Round 36 — Final shell.js slices: profile UI and persistence hooks split out
- Status: done (D-032 complete: every domain now has its own script)
- Change: the profile section (79 lines: profile element consts, LS keys, `PROFILE_DEFAULT`/`SAVE_DIR`, `profileHome`/`profileSaveRoot`, profile list/chips, `startGame`) moved to `shell/profile.js` loaded **first**, and the persistence section (65 lines: `migrateJapaneseDefault`, `saveWarning`, the `CDDA_ON_IDBFS_*` hooks) moved to `shell/persistence.js` loaded after `boot.js`. The audit drove the order: profile's top level needs only `document`/`localStorage`, while `shell.js`'s Module ENV initializer calls `profileHome()` at load time; the hooks touch `noticeMessage`/`Module` only at call time. `shell.js` drops 381 → 75 lines and now holds only the shared `canvas`/`loadingMessage`/`settingsMenu` consts and the `Module` definition — itself a coherent domain (the Emscripten configuration surface). Final load order: profile → asset-cache → ime-bridge → shell (Module) → boot → persistence → mod-installer → error-reporting.
- Consumers migrated together: `idbfs_sync_test.js` slices the save-warning hooks from `persistence.js` now (syntax-checked; execution still needs `CDDA_SRC`); `stage-site.sh` copies/requires both files; `sync-dist`/`checkDistSync` carry them; `checkShellContract` requires both tags and scans all eight scripts; `checkProfilePathSSOT` moved its declaration exemptions to `profile.js` and scans four scripts; `checkShellStorageKeys` scans the two new files too.
- Ledger corrections the split exposed in `CONFIG_OWNERSHIP.md`: the bridge table still named `shell/shell.js` as owner of the IDBFS hooks (now persistence.js), `CDDA_SET_TEXT_INPUT`/`cddaImeState` (ime-bridge.js since Round 32), `setFsNeedsSync`'s caller (mod-installer.js since Round 33), and `cdda_web_wants_ime` had the direction backwards (it is defined in patched `src/sdltiles.cpp`, never in the shell). `CDDA_PROFILE`'s owner moved to `profile.js`. `CURRENT_STATE.md` diagram/rows updated.
- Verification: `verify-static` PASS (82 checks); asset-loader/IME and `run-tests.sh` PASS 2 / FAIL 0 / SKIP 8 unchanged. Chromium: full eight-script order, profile helpers resolve, `CDDA_ON_IDBFS_SYNC_STATE` shows and clears the save warning, profile screen renders, `Module.ENV.HOME` unset pre-profile. `stage-site.sh`: exit 0 staged, exit 1 when `profile.js` absent.
- Negative tests 3/3: literal inside `profileSaveRoot` → FAIL; renamed IDBFS hook → FAIL (undeclared-key direction); hand-built home path in `persistence.js` → FAIL.

### Round 35 — Fifth shell.js domain slice: boot/settings/export becomes shell/boot.js
- Status: done (fifth slice of D-032; profile UI, the IDBFS persistence hooks and the Module definition remain in `shell.js`)
- Change: `booted`/`loadScript`, `boot()`, the menuready listener, settings wiring (gear/fullscreen/switch-player), `noticeMessage` and the save-export handler (172 lines) moved verbatim (dedented) to `shell/boot.js`, loaded after `shell.js` because its top-level wiring reads the `canvas`/`settingsMenu`/`loadingMessage` constants declared there. Audit: everything else it touches (`profileSaveRoot`, `Module`, `showFatalError`, asset-cache functions/constants) is call-time; in the other direction the rest of the shell reaches it only via `boot()` from `startGame` and `noticeMessage()` from the IDBFS error hook, both call-time, and mod-installer reads `booted`/`noticeMessage` in handlers. `migrateJapaneseDefault` and the IDBFS hooks stay in `shell.js`, so `idbfs_sync_test.js`'s slice needed no change. `shell.js` 381 → 213 lines.
- Consumers migrated together: `asset_loader_test.js` reads the `boot()` region from `boot.js` (same markers/outcomes); `stage-site.sh` copies/requires it; `sync-dist`/`checkDistSync` carry it; `checkShellContract` requires the tag and scans all six scripts. Because the export handler and boot body are exactly where save-path/asset-name/cache literals used to be hand-built, `checkProfilePathSSOT`, `checkAssetNameSSOT` and `checkShellStorageKeys` now also scan `boot.js` (pooled counts). `CURRENT_STATE.md` diagram + row updated.
- Verification: `verify-static` PASS (78 checks); asset-loader/IME and `run-tests.sh` (PASS 2 / FAIL 0 / SKIP 8) unchanged. Chromium: order asset-cache → ime-bridge → shell.js → boot.js → mod-installer → error-reporting; gear toggles the settings menu, canvas click hides it, `noticeMessage` displays (its `errorShown` read resolves in error-reporting.js). `stage-site.sh`: exit 0 staged, exit 1 when `boot.js` absent.
- Negative tests 3/3: hand-built home path in `boot.js` → FAIL; script tag removed → FAIL; cache-name literal in `boot.js` → FAIL.

### Round 34 — Fourth shell.js domain slice: error reporting becomes shell/error-reporting.js
- Status: done (fourth slice of D-032; profile UI and boot/settings/export remain in `shell.js`)
- Change: the error-reporting section (42 lines: overlay lookups, `errorShown`, `showFatalError`, `onerror`/`unhandledrejection` registration, `Module.onAbort`, `onbeforeunload`) moved verbatim (dedented) to `shell/error-reporting.js`, loaded **last** — the audit showed it assigns `Module.onAbort` at load time, so it must run after `shell.js` defines `Module`; every other cross-reference (`showFatalError` call sites, `errorShown` reads in `noticeMessage` and ime-bridge handlers) is at call time. Loading last also preserves today's relative order (the section was the file tail) and deliberately does not "improve" failure behaviour by registering handlers earlier than before. `shell.js` 421 → 381 lines.
- No bench test slices this section (asset-loader/IME stub `showFatalError`/`errorShown`), so no test loading changed. Consumers migrated: `index.html` tag, `sync-dist`/`checkDistSync`, `ci/stage-site.sh` (copy + outright require), `checkShellContract` (tag required, five-script scan), `CURRENT_STATE.md` row.
- Verification: `verify-static` PASS (76 checks); asset-loader/IME and `run-tests.sh` (PASS 2 / FAIL 0 / SKIP 8) unchanged. Chromium: order asset-cache → ime-bridge → shell.js → mod-installer → error-reporting; `showFatalError` exercised for real (overlay `display:block`, detail text set, loading message hidden, `errorShown` flips); `Module.onAbort`/`window.onerror` are functions. `stage-site.sh` synthetic bundle: exit 0 staged, exit 1 when the file is absent from the shell dir.
- Negative tests 3/3: script tag removed → FAIL; nonexistent id dereferenced from `error-reporting.js` → FAIL; `ci/` path referenced from it → FAIL.

### Round 33 — Third shell.js domain slice: mod installer becomes shell/mod-installer.js
- Status: done (third slice of D-032; profile UI, boot/settings/export and the error overlay remain in `shell.js`)
- Change: the mod installer section (168 lines: `modRoot`, `fsReady`, `requestPersist`, `listInstalledMods`, `removeDirRecursive`, `renderModList`, install/manage wiring) moved verbatim (dedented) to `shell/mod-installer.js`, loaded **after** `shell.js` — the audit showed its `booted`/`settingsMenu`/`noticeMessage`/`profileSaveRoot` references are all inside handlers, and the rest of `shell.js` references none of its identifiers (the game discovers mods by scanning the FS). Loading last preserves today's relative order (the section executed after those globals were initialized). `shell.js` 585 → 421 lines.
- Consumers migrated together: `bench/idbfs_sync_test.js` used the section header as its slice end marker — now ends at `var Module` (syntax-checked; execution still needs `CDDA_SRC`, SKIP unchanged); `asset_loader_test.js` fallback marker updated likewise. `ci/stage-site.sh` copies/requires `mod-installer.js`; `sync-dist`/`checkDistSync` carry it; `checkShellContract` requires the tag and scans all four scripts.
- Guard hardening beyond the move: `checkProfilePathSSOT` now scans `shell/mod-installer.js` too (use-count pooled; declaration exemptions only in `shell.js`), so `modRoot`'s save path cannot escape the SSOT ban by having moved — negative test A proves it fires in the new file.
- Verification: `verify-static` PASS (74 checks); asset-loader/IME suites PASS, `run-tests.sh` PASS 2 / FAIL 0 / SKIP 8. Chromium: order asset-cache → ime-bridge → shell.js → mod-installer.js, `modRoot()` = `/home/web_user/.cataclysm-dda/mods`, both button handlers wired, pre-boot Manage Mods click returns without opening the overlay. `stage-site.sh`: exit 0 staged, exit 1 when `mod-installer.js` absent.
- Negative tests 3/3: hand-built home path in `mod-installer.js` → FAIL (named with the new file); script tag removed → FAIL; nonexistent id dereferenced from `mod-installer.js` → FAIL.

### Round 32 — Second shell.js domain slice: IME bridge becomes shell/ime-bridge.js
- Status: done (second slice of D-032; four domains remain in `shell.js`)
- Change: the IME bridge section (99 lines: `window.cddaImeState`, `CDDA_SET_TEXT_INPUT`, `imeRefocus`/`imeSwallowKey`, proxy composition handlers) moved verbatim (dedented) to `shell/ime-bridge.js`, loaded between `asset-cache.js` and `shell.js`. Pre-move audit: the section's top-level statements touch only `document`/`window`; its `canvas` (3 refs) and `errorShown` (6 refs) references sit inside handlers that fire after all scripts ran; and the rest of `shell.js` references none of its identifiers — coupling to the game is solely through the `window` globals the C++ runtime calls. `shell.js` 680 → 585 lines.
- Consumers migrated together: `bench/ime_bridge_test.js` reads `shell/ime-bridge.js` (marker to EOF, same fail-loud discipline); `ci/stage-site.sh` copies/requires `ime-bridge.js` and greps `compositionstart`/`compositionupdate` there; `sync-dist`/`checkDistSync` carry it; `checkShellContract` requires the script tag and scans all three scripts (the layering guard already walks `shell/*.js`, so the new file was covered without a change — proven by negative test C). `CURRENT_STATE.md` row repointed.
- Verification: IME vm suite PASS with unchanged outcomes (asset loader and `run-tests.sh` PASS 2 / FAIL 0 / SKIP 8 likewise); `verify-static` PASS (72 checks). Chromium: script order asset-cache → ime-bridge → shell.js, `CDDA_SET_TEXT_INPUT(1)` focuses `#ime-proxy`, `(0)` blurs it, `cddaImeState` shape correct, profile screen renders. `stage-site.sh` synthetic bundle: exit 0 staged; shell dir lacking `ime-bridge.js` → exit 1 named error.
- Negative tests 3/3: script tag removed → FAIL; nonexistent id dereferenced from `ime-bridge.js` → FAIL (contract scan reaches the new file); `ci/` path referenced from `ime-bridge.js` → FAIL (layering scan reaches it).

### Round 31 — First shell.js domain slice: asset cache becomes shell/asset-cache.js
- Status: done (first slice of D-032; remaining domains still trigger-deferred)
- Change: the persistent asset-cache section (109 lines: `ASSET_CACHE*`, `ASSET_BASE`/`ASSET_WASM`/`ASSET_DATA`, `showLoadProgress`, `cachedAssetResponse`, `instantiateCachedWasm`) moved verbatim (dedented) to `shell/asset-cache.js`, loaded before `shell.js` with `defer` so execution order is unchanged. `boot()` and the other five domains stay in `shell.js` (779 → 680 lines). Before moving, the section was audited: zero references to `getElementById`/`Module`/`booted`/`loadScript`/`showFatalError` inside it; its only external touch is `loadingMessage`, read at download-progress time after both scripts ran.
- Consumers migrated in the same round (no long-lived parallel system): `bench/asset_loader_test.js` now evaluates `asset-cache.js` + the `boot()` region of `shell.js` in load order with the same fail-loud markers; `ci/stage-site.sh` copies and requires `asset-cache.js` outright and greps `showLoadProgress` there; `scripts/sync-dist.mjs`/`checkDistSync` carry it into `dist/`; `checkShellContract` scans both scripts and requires the new script tag; `checkShellStorageKeys` parses declarations from `asset-cache.js` and bans cache literals in both files; `checkAssetNameSSOT` parses `ASSET_BASE` from `asset-cache.js`, counts uses across both, bans the literal in either. `CURRENT_STATE.md` ownership rows repointed.
- Verification: `node --check` clean on both files; `asset_loader_test.js` PASS (all boot/fallback cases), `ime_bridge_test.js` PASS, `bash bench/run-tests.sh` PASS 2 / FAIL 0 / SKIP 8; `verify-static` PASS (70 checks). Chromium over HTTP: both scripts load in order, `ASSET_BASE`/`ASSET_WASM`/`ASSET_CACHE` resolve to the previous values, `cachedAssetResponse`/`instantiateCachedWasm`/`boot` are functions, profile screen renders. `stage-site.sh` on a synthetic bundle: exit 0 with `asset-cache.js` staged; shell dir lacking the file → exit 1 with a named error.
- Negative tests 3/3: literal asset name reintroduced in `shell.js` → FAIL; hand-copied `cdda-assets-` literal in `shell.js` → FAIL; `ASSET_BASE` drift in `asset-cache.js` → FAIL.

### Round 30 — Convergence assessment: remaining candidates evaluated and dispositioned
- Status: done (assessment round; no code change)
- Full-tree scans re-run (duplicate-shingle scan over 61 files, dead-function scan over all shell scripts, reference scan over bench sources, literal-frequency scan over `shell.js`). Cross-file duplication is down to the bench standalone-compile idioms (each measurement file must compile alone — a shared header there would be a false SSOT) and the deliberate mirrors (`dist/`, `manual/`, workflow↔make-args asset names), all guarded. No dead shell functions exist.
- Evaluated and deliberately **not** done, with reasons recorded so they are not re-scanned:
  - Split `shell/shell.js` (779 lines) into per-domain files (D-003 follow-up): the vm slice tests (`asset_loader_test.js`, `ime_bridge_test.js`, `idbfs_sync_test.js`) extract regions from the single file; a classic-script split would depend on shared global lexical scope and a module split means redesigning those tests. The guards added since (storage keys, profile path, asset names, shell contract, bridge) now pin the contracts a split would need. Deferred with a trigger (T32/D-032): revisit if the file passes ~1200 lines or parallel editing of it actually happens.
  - `#mod-zip-input` fetched twice (adjacent lines 515/517): a named const encapsulates one DOM query in one setup block — no.
  - Two `cleanup()` one-liners (`bench/run-all.sh`, `ci/setup-binaryen.sh`): unrelated bodies (kill server vs rm temp dir) — extracting spreads them.
  - `"Content-Type"` literal x3 in `shell.js`: a universal standard header name through a case-insensitive API; a const would encapsulate nothing.
  - Comment-tracking loop duplicated in two `verify-static` guards (~12 lines): the guards' scanning semantics deliberately differ (JS block comments vs shell `#`); extraction churn exceeds benefit at two callers.
  - Per-job `actions/checkout`/`download-artifact` repetition in the workflow: fresh-runner-per-job is the platform contract, and YAML changes cannot be verified locally (no parser, no CI run). The asset tokens there are already constrained by `checkAssetNameSSOT`.
- Blocked items unchanged: patch merge/reorder and `bench/yield_input_latency.c` wiring (T29) need an emsdk + patched CDDA build loop; `dist/`/`manual/` deletion and `docs/measurements/` archival are product decisions.
- Verification: `verify-static` PASS (68 checks, 27 guards); `bash bench/run-tests.sh` PASS 2 / FAIL 0 / SKIP 8; tree clean.

### Round 29 — The bench tiers were accounted by hand, and the SKIP reasons lied
- Status: done
- Finding (D-031): `run-tests.sh` reported the three browser tests as skipped because they need "emcc+Chromium — see run-all.sh", but `run-all.sh` never executes them: they are a manual tier (`CDDA_EMCC`/`CDDA_EMXX` + patched CDDA + playwright-core, per `bench/README.md`). The pointer sent a reader to a runner that would not run them. Separately, nothing kept the two hand-written lists (`run-tests.sh` run/skip names, `run-all.sh` `BROWSER_BENCHES`) in agreement with the files actually in `bench/` — which is how `yield_input_latency.c` fell out of every list (D-029).
- Change: SKIP reasons now state the real prerequisites per file. New guard `checkBenchTierAccounting` accounts in both directions: every `bench/*_test.{js,py}` is run/skip-listed by name in `run-tests.sh` and vice versa (floor 8); every `bench/*.c|*.cpp` is built by `run-all.sh` **or** named in `docs/measurements/FACTS.md` — the first draft enforced runner-only and immediately exposed five FACTS-only sources (`activity_profiler_logic.cpp`, `input_queue_drop.c`, `input_queue_fix.c`, `input_queue_pump_discard.c`, `progress_refresh_rate.c`), so the model now has the two real classes plus the single D-029 exception. Measured state: 10 tests, 13 browser benches, 21 sources, all accounted.
- Negative tests 3/3: unlisted `zzz_new_test.js` → FAIL; dropped SKIP line → FAIL; ghost `BROWSER_BENCHES` entry → FAIL.
- Verification: `verify-static` PASS (68 checks, 27 guards); `bash bench/run-tests.sh` PASS 2 / FAIL 0 / SKIP 8 with the corrected reasons rendering.

### Round 28 — The staging scripts consumed the names by literal
- Status: done
- Finding (D-030): Round 27 made the asset base name declared-once on both sides, but the staging consumers still re-literal'd the file names — `prepare-bundle.sh` used `$CDDA_TARGET_JS`/`_WASM` yet hard-coded `.data`/`.data.js`, `prepare-data.sh` hard-coded both data names at seven sites (including the progress-monitor heredoc), and `stage-site.sh` hard-coded all four. A rename would have required editing declarations *and* consumers, in the last scripts before deploy.
- Change: `make-args.sh` now declares `CDDA_TARGET_DATA` and `CDDA_TARGET_DATA_JS` beside the existing pair (registered in `CONFIG_OWNERSHIP.md` — `checkConfigOwnership` correctly refused the new keys until declared; it also caught a prose `CDDA_TARGET_*` token in a comment, which reads as an undeclared key). All three consumers source `make-args.sh` and use the variables; `stage-site.sh` gained the canonical `BASH_SOURCE[0]` `SCRIPT_DIR` to do so.
- Verification (behavioural, not just syntactic): expansion proof by sourcing `make-args.sh` in bash; `prepare-bundle.sh` and `stage-site.sh` run end-to-end on a synthetic tree — bundle exit 0 with exactly the seven files, staging exit 0, staging exit 1 with the wasm removed. `prepare-data.sh` cannot run locally (needs EMSDK + CDDA tree): `bash -n` + expansion proof + guard; the swaps are pure literal→variable at identical positions.
- Guard: `checkAssetNameSSOT` extended — literal base name banned in the three consumers (comments skipped), all four declarations cross-checked against `ASSET_BASE`, and every asset token in the workflow must be one of the four derived names (floor 4). Negative tests 3/3: literal in `prepare-bundle.sh` → FAIL; `CDDA_TARGET_DATA` drift → FAIL; workflow token typo → FAIL.
- Verification totals: `verify-static` PASS (67 checks, 26 guards); `bash bench/run-tests.sh` PASS 2 / FAIL 0 / SKIP 8.

### Round 27 — The asset names were literals at eight runtime call sites
- Status: done
- Finding (D-028): the Emscripten output base name `cataclysm-tiles` was declared by the build in `ci/make-args.sh` (`CDDA_TARGET_JS`/`CDDA_TARGET_WASM`, needed by the Makefile target) but the runtime fetched `cataclysm-tiles.wasm`/`.data` through bare literals at **eight** sites in `shell.js` — the cache loader's three fetches, the streaming-failure reacquire, the last-resort `fetch(..., {cache:"reload"})`, both `loadScript` calls, and the two `assetTags[...]` lookups that stamp `CDDA_DATA_VERSION`. Renaming the target meant hunting all eight; worse, renaming on one side only ships a page fetching files the build never produced.
- Change: `ASSET_BASE` declared once in `shell.js`, `ASSET_WASM`/`ASSET_DATA` derived from it; all eight sites migrated. Resolved values verified byte-identical in Chromium (`ASSET_WASM` = `cataclysm-tiles.wasm`, `ASSET_DATA` = `cataclysm-tiles.data`, profile screen renders).
- Guard: `checkAssetNameSSOT` — no `cataclysm-tiles` literal in `shell.js` outside the declaration (comments tracked), each constant used ≥3 times, and `ASSET_BASE + ".js"/".wasm"` must equal `make-args.sh`'s `CDDA_TARGET_JS`/`CDDA_TARGET_WASM`. Two literals, one enforced fact (the D-011 pattern). Negative tests 3/3: literal at the fetch site → FAIL; `ASSET_BASE` drifted → FAIL; `CDDA_TARGET_WASM` drifted → FAIL.
- Also evaluated and deliberately **not** extracted: `#mod-zip-input` is fetched twice (lines 515/517, adjacent, one setup block — a named const buys nothing); the two `cleanup()` one-liners in `bench/run-all.sh`/`ci/setup-binaryen.sh` have unrelated bodies (Deletion Test fails); the `bench/*.c` measurement duplicates are per-file standalone builds (each must compile alone, so a shared header would be a false SSOT).
- Verification: `verify-static` PASS (67 checks, 26 guards); `bash bench/run-tests.sh` PASS 2 / FAIL 0 / SKIP 8; `asset_loader_test.js` and `ime_bridge_test.js` PASS; `dist/` synced.

### Round 26 — Five copies of the save path, three different defaults
- Status: done
- Finding (D-027): `/home/<profile>/.cataclysm-dda` was hand-built in **five** places in `shell.js` with **three** different fallbacks — `"/home/" + profile` (startGame L65, preRun L688), a hardcoded `"/home/web_user/.cataclysm-dda"` literal (save export L345), and a bare `"web_user"` fallback (modRoot L427, preRun L687). Changing the default profile name or the save directory layout meant finding all five, and they had already drifted in shape. This is the highest change-amplification surface left in the runtime shell: the path is the address of every user's save data.
- Change: `PROFILE_DEFAULT`, `SAVE_DIR`, `profileHome(profile)` and `profileSaveRoot(profile)` declared once at the top of `shell.js`; all five sites migrated to them. `startGame`'s `if (!profile) return;` guard, preRun's `|| PROFILE_DEFAULT` and `Module.ENV`'s `if (window.CDDA_PROFILE)` are unchanged, so no falsy value newly reaches a helper.
- Equivalence measured, not asserted: 24/24 comparisons across every reachable profile name (`sanitize()` guarantees `[a-z0-9_-]{1,24}`) equal the old expressions for home, save root, mod root and env home. The only differing inputs are falsy ones, and all three sites that could receive one are guarded above the call. `Module.ENV.HOME` still stays unset when no profile was chosen — that asymmetry is deliberate and preserved.
- Verified in Chromium over HTTP: `profileHome()` → `/home/web_user`, `profileHome('alice')` → `/home/alice`, `profileSaveRoot('alice')` → `/home/alice/.cataclysm-dda`, `modRoot()` → `/home/web_user/.cataclysm-dda/mods`, profile screen still renders.
- Guard: `checkProfilePathSSOT` fails on any `"/home/"`, `"web_user"` or `"/.cataclysm-dda"` literal outside the two constant declarations and `profileHome`'s own definition, with a floor of 4 helper uses. Block comments are tracked across lines so the doc comment describing the path does not fire; `profileSaveRoot` is deliberately **not** exempt, so a literal reappearing inside it is caught.
- Negative tests 3/3 (first pass 2/3 — case C proved the initial exemption of both helper bodies was too wide): hand-built save root → FAIL, hardcoded default name → FAIL, literal save dir inside `profileSaveRoot` → FAIL.
- Verification: `verify-static` PASS (66 checks, 25 guards); `bash bench/run-tests.sh` PASS 2 / FAIL 0 / SKIP 8; `node --check shell/shell.js` clean; `dist/` synced.

### Round 25 — The patch overlap map was correct, and unchecked
- Status: done
- Finding (D-026): `PATCH_OWNERSHIP.md`’s shared-file table is the document a maintainer reads to decide whether a patch can be reordered or merged. It is fully derivable from the `+++ b/` headers, but nothing verified it. A patch gaining or losing a file would leave 11 rows describing a world that no longer exists, while the table kept reading as authoritative.
- Verified by hand first: **11/11 rows match the patches exactly, including apply order** (`sdltiles.cpp` across 4 patches, `init.cpp`/`game.cpp`/`do_turn.cpp` across 3, seven more across 2). The table is currently correct, which is exactly why locking it in is cheap now — no correction to argue about, only a regression to prevent.
- Guard: `checkPatchOverlapMap` re-derives the overlap in manifest order and fails when a shared file has no row, a row’s patch order differs from apply order, or a row names a file that is no longer shared. Floor of 5 shared files, so an unparseable patch set fails instead of passing vacuously.
- Negative tests (3/3): delete the `src/ui_manager.cpp` row → FAIL; reverse `src/game.cpp`’s order → FAIL; add a row for `src/sdltiles.h` → FAIL.
- Verification: `verify-static` PASS (65 checks, 24 guards).
### Round 24 — The guards were never enforced
- Status: done
- **Finding (D-024).** Round 23 built a guard that catches the dead-site regression locally. It would not have helped: the workflow has six jobs and **none of them ran `scripts/verify-static.mjs`**. All 22 guards accumulated across rounds 1–23 were advisory. A push could ship a broken shell with every check green — which is exactly how D-022 reached `dist/` in the first place.
- Change: `Verify repo invariants` (`node scripts/verify-static.mjs`) added to the `plan` job, immediately after checkout and before the CDDA source prep, so a structural failure costs seconds instead of a full build. `manual/` synced from the workflow.
- **Finding (D-025).** `ci/stage-site.sh` is the last step before deploy and validated only that files exist. A page whose `<style>`/`<script>` tags do not balance parses its whole body as text — the site is blank and every existing check still passes. Its `shell.js`-absent branch grepped `index.html` for hooks that left that file in round 9, so the branch was both unreachable and, if reached, guaranteed to fail.
- Change: tag open/close parity check for `<style>`/`<script>` on the staged page; the dead else-branch removed and `shell.js` required outright instead of silently skipped.
- Guard: `checkVerifyStaticInCi` asserts the workflow invokes `verify-static` inside the `plan` job. It strips whole-line comments before scanning — the first negative test showed a commented-out `# TODO: node scripts/verify-static.mjs` satisfied the check, so that was fixed and re-tested.
- Verification: `stage-site.sh` exercised against a synthetic bundle — good page → exit 0, the exact `0da45f1` breakage → exit 1 `unbalanced <style> tags: 1 open vs 0 close`, build without `shell.js` → exit 1. `verify-static` PASS (64 checks); `bash -n` clean.
- Negative tests: `checkVerifyStaticInCi` 3/3 (step removed, step in wrong job, comment only).
### Round 23 — The site was dead, and every check passed
- Status: done
- **Finding (D-022).** Round 9 split `index.html` into `shell.css`/`shell.js` and removed the `</style>` **and** `</script>` closing tags while leaving the `<style>` and `<script type="text/javascript">` **opening** tags. An unclosed `<style>` captures everything after it as CSS text, so the entire body — every div, the canvas, the loader — was swallowed as a stylesheet and never became DOM. The `<script>` became part of that same text, so `shell.js` never executed either. The site did not start.
- **Confirmed in a real browser**, not inferred from the source: served `shell/` over HTTP and loaded it in Chromium. The parsed document contained HTML, HEAD, META×3, TITLE, BODY and nothing else — zero DIVs, no canvas, `window.cddaImeState` undefined. After the fix: profile screen visible (`flex`, 720px, `#1a1a1a`), canvas present, 10 body children, `shell.js` loaded, `window.CDDA_SET_TEXT_INPUT` and `window.CDDA_ON_IDBFS_SYNC_STATE` both functions, screenshot renders correctly.
- **Why nothing caught it (D-023).** `checkShellContract` asserted that `index.html` *contains* `href="shell.css"` and `src="shell.js"`. Both were still true. String containment is not a structural claim: it cannot separate a working page from a blank one. Round 9 recorded the split as complete on the strength of those checks — a guard that answered a different question than the one that mattered.
- Change: removed both orphan tags from `shell/index.html`; `dist/` carried the identical break and was regenerated with `scripts/sync-dist.mjs`.
- Guard: `checkShellContract` now asserts `<style>`/`<script>` open-close parity, that an opening `<script>` is not immediately followed by another `<script>`, and that an opening `<style>` is not immediately followed by markup. Proven against the **real** regression rather than a synthetic one: reconstruct `index.html` exactly as `0da45f1` left it, keep `dist/` in sync so the drift check stays quiet — old guard `PASS (63 checks)` on a dead page, new guard `FAIL` naming both counts. Negative tests: 3/3.
- Also removed (D-024 candidate, committed separately): `asset_loader_test.js`, `ime_bridge_test.js` and `idbfs_sync_test.js` each read `index.html` only to feed a `shellJs` fallback that the split made unreachable — all six slice markers resolve in `shell.js` and none resolve in `index.html`. The dead branch implied `index.html` is still a place shell code can live, which is the assumption that produced this round's bug.
- Verification: `verify-static` PASS (63 checks); `bench/run-tests.sh` PASS 2 / FAIL 0 / SKIP 8; Chromium render confirmed.
### Round 22 — The self-directory guard was narrower than its claim
- Status: done
- Finding (D-021): round 21 fixed `$0` in `ci/*.sh` and added `checkSelfDirResolution`, but that guard walked only `ci/` and reported "8 ci scripts" — a number that reads as repo-wide. Three tracked scripts carried the identical defect outside its scan: `bench/run-all.sh:19`, `bench/run-tests.sh:18`, `scripts/build-local.sh:11`. A guard that claims more than it scans is worse than none: the wrong form survives *and* the green check says it cannot.
- Change: all three now derive their directory from `BASH_SOURCE[0]`. No behaviour change on the documented path — all three are documented as `bash <path>`, where `"$0"` is correct — so this removes a latent failure rather than fixing a live one. That is exactly why it needs a guard: nothing observable changes until someone sources them.
- Guard: `checkSelfDirResolution` now walks `collectBashFiles()` (the same enumerator `checkBash` uses), so `ci/`, `scripts/` and `bench/` are covered by construction instead of by a hardcoded directory. Added the anti-vacuity floor every other guard here has — under 10 scripts found is a FAIL, so a broken walk cannot pass by scanning nothing. Lowercase `script_dir` detection folded into the same single pass.
- Diagnostic fix: the floor failure message hardcoded "floor 10" instead of the actual threshold, so raising the floor for a test produced a misleading message. It now interpolates the constant.
- Negative tests (4/4): revert `bench/run-all.sh` to `$0` → FAIL naming `bench/run-all.sh:20`; revert `bench/run-tests.sh` → FAIL; revert `scripts/build-local.sh` → FAIL; raise the floor to 999 → FAIL naming the real count *and* the real floor.
- Verification: `verify-static` PASS (63 checks, 20 scripts scanned, 9 declaring `SCRIPT_DIR`); `bench/run-tests.sh` PASS 2 / FAIL 0 / SKIP 8; `bash -n` clean on all three changed scripts.
### Round 21 — One self-directory form across ci scripts
- Status: done
- Finding (D-020): eight `ci/*.sh` locate their own directory, in **three** spellings plus five inline copies. The `"$0"` form (4 scripts) is a real defect: `$0` is the *caller's* path once a script is sourced, so the directory resolves to the caller's tree. Synthesised issue: a probe in `ci/` sourced from `/tmp` resolved to `/tmp` with `$0` and to `ci/` with `BASH_SOURCE[0]`. These scripts are invoked both ways — `apply-patches.sh` sources its siblings, and the composite actions call them directly — so the wrong-resolution path was reachable. `shard-plan.sh` was worst: `"$( dirname "$0" )/make-args.sh"` had no `cd`/`pwd`, producing a purely relative path that only works if the caller happens to be in `ci/`.
- Change: one declaration, `SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"`, placed immediately after `set -euo pipefail` in all 8 scripts so nothing can reference it before it exists (`apply-patches.sh` had it 246 lines after first use). Five inline forms replaced with `"$SCRIPT_DIR/..."`. Lowercase `script_dir` in `link-fingerprint.sh` unified.
- Compatibility: no behaviour change on the direct-invocation path CI exercises — the same directory resolves. Proven by sourcing all 8 declarations from an unrelated directory: **8/8 resolve to `ci/`**, against 8/8 wrong under the old form.
- Guard: `checkSelfDirResolution` fails on any `dirname "$0"` (excluding comments), any `SCRIPT_DIR=` lacking `BASH_SOURCE[0]`, and any lowercase `script_dir=`. Negative tests (3/3): reintroduce `$0` → FAIL naming the line; `SCRIPT_DIR="$PWD/ci"` → FAIL; restore lowercase → FAIL.
- Verification: `verify-static` PASS (63 checks); `bench/run-tests.sh` PASS 2 / FAIL 0 / SKIP 8; `bash -n` clean on every `ci/*.sh`.

### Round 20 — Bridge contract verification
- Status: done
- Finding (D-019): `CONFIG_OWNERSHIP.md` states that "`ci/apply-patches.sh` greps for both sides after patching, so a rename on one side fails the build". It did not. Of seven shell↔C++ names, `CDDA_ON_IDBFS_SYNC_STATE`, `CDDA_ON_IDBFS_ERROR` and `setFsNeedsSync` had no grep, and `setFsNeedsSync`/`cddaImeState` were also absent from the contract table. Those greps are the *only* verification these names receive: the shell side is untyped JS and the patched upstream source is not in this repo, so nothing local can observe the other end of the crossing.
- Change: three greps added (each confirmed to appear as added `+` text in a patch — 2, 3 and 2 lines respectively — so they match real post-patch source rather than being dead checks); `setFsNeedsSync` and `cddaImeState` added as contract rows with their actual direction (the patch *defines* `setFsNeedsSync` and *reads* `cddaImeState`).
- Guard: `checkBridgeContract` parses the bridge table and fails when a declared name is not grepped by `apply-patches.sh`, with a floor of 5 keys. Negative tests (3/3): declare `CDDA_NEW_HOOK` with no grep → FAIL naming it; delete the `cddaImeState` grep → FAIL naming it; gut the bridge section → FAIL as vacuous.
- Cross-check: all 21 (now 22) grep anchors in `apply-patches.sh` are backed by patch additions. Two (`CATA_WEB_YIELD`, `MessageChannel`) also appear in removed lines, which is benign — they are inside Japanese comments being rewritten, not functional code.
- Verification: `verify-static` PASS (62 checks); `bash -n ci/apply-patches.sh` clean.

### Round 19 — Asset cache name as one constant
- Status: done
- Finding (D-018): `shell.js` opened the cache with `ASSET_CACHE` but decided which buckets were stale with a hardcoded `name.indexOf("cdda-assets-")`. The two agree today only because nobody renamed the family. That cleanup exists explicitly to prevent a naming bump from stranding ~200MB of unreachable data on a small disk — so the failure mode of the drift is silent storage exhaustion, not an error.
- Change: `ASSET_CACHE_PREFIX = "cdda-assets-"`; `ASSET_CACHE = ASSET_CACHE_PREFIX + "v1"`; the cleanup uses the prefix constant. Resolved value unchanged (`cdda-assets-v1`), so existing users keep their cached assets — the cache name is persisted user-visible state, not an internal key.
- Guard: `checkShellStorageKeys` resolves `ASSET_CACHE` from its declarations and fails on any `cdda-assets*` literal outside a `const ASSET_CACHE*` definition, skipping block comments so prose may quote the name. Its first version excused literals appearing in any declared constant — which excused exactly the prefix constant, letting the original bug back in. The negative test caught that, not review.
- Negative tests (3/3): reintroduce `name.indexOf("cdda-assets-")` → FAIL; add a stray `cdda-assets-v0` constant → FAIL; the unrelated `cdda_web_profiles` keys stay green.
- Secondary finding: the fix broke `bench/asset_loader_test.js`, which slices a region of `shell.js` between two `indexOf` markers. The new constant sat above the start marker, so the test evaluated a fragment referencing a name defined above it and died with `ASSET_CACHE_PREFIX is not defined`. Fixed by anchoring on the first cache-block constant and asserting both markers resolve; the slice now covers 175 lines including `boot()` and `cachedAssetResponse()`, so the coverage claim is verified rather than assumed.
- Verification: `verify-static` PASS (61 checks); `bash bench/run-tests.sh` PASS 2 / FAIL 0 / SKIP 8.

### Round 18 — Workflow script-path resolution
- Status: done
- Change (T17): the workflow and the three composite actions name 15 repo paths — `ci/*.sh`, `shell/index.html` — all in the `./` / `../` form because job steps run with a `working-directory` inside the CDDA checkout. Nothing verified any of them. Renaming `ci/verify-wasm.sh` breaks only CI, on the next push, with the failure appearing on a runner instead of locally. Every other path-reference class in the repo already had a guard (map paths, local action refs, patch manifest, `dist/`, `manual/` parity); these were the remaining ones.
- Guard: `checkWorkflowScriptPaths` parses the workflow plus every `.github/actions/*/action.yml`, resolves each reference by basename inside its owning directory, and fails on a missing target. Floor of 10 refs so it cannot pass vacuously.
- Note on the first measurement: a naive substring scan reported that nearly every `ci/*.sh` was "referenced by the workflow", while a repo-relative regex found only one. Both were wrong — the invocation form is `../ci/x.sh`, relative to the job's working directory. The guard encodes the real form.
- Negative tests (3/3): rename `ci/setup-binaryen.sh` on disk → FAIL; point a composite action at `setup-binaryen-v2.sh` → FAIL; point the workflow at `shell/index-next.html` → FAIL.
- Verification: `node scripts/verify-static.mjs` → PASS (60 checks); 15 references resolve.

### Round 17 — Dependency-direction and cycle enforcement
- Status: done
- Change (T15, D-009 correction): `CURRENT_STATE.md` §3 has declared a dependency direction since Round 14, but no guard inspected cross-module edges — the 17 wired checks covered syntax, parity, ownership and manifest faithfulness, none of which can tell whether `ci/` started sourcing from `scripts/`. D-009 was marked "Resolved (structural level)" citing action-ref/config/patch checks that do not test layering at all.
- Measured before writing the guard (not assumed): 17 `ci/*.sh`, 16 source edges, 0 cycles, 0 forbidden references. So this round is purely preventive — which is exactly what the objective asks for ("convert established norms into machine-checkable constraints").
- Guard: `checkLayering` — (1) no `ci/*.sh` sources a `scripts/` file, (2) no `shell/*.{html,js,css}` references a `ci/`/`scripts/` path, (3) no `bench/*.{js,mjs}` requires from `ci/`, (4) the `ci/` sourced-helper graph is acyclic (DFS with three-colour marking). Fails loudly when fewer than 10 edges are parsed, so a regex that stops matching cannot silently pass.
- Comment handling: the first version fired on a CSS comment that merely mentioned `ci/progress.sh`. Comments are now stripped before scanning (HTML `<!-- -->`, CSS/JS `/* */`, JS `//`), because a guard that punishes documentation gets deleted by the next agent instead of obeyed.
- Negative tests (5/5 correct): inverted `ci/link.sh` sourcing `../scripts/build-local.sh` → FAIL; injected `progress.sh → link.sh` cycle → FAIL reporting the full cycle path; `shell.js` naming `ci/tune-makefile.sh` → FAIL; `bench` requiring `../ci/make-args.sh` → FAIL; comment-only mention → stays green (no false positive).
- Verification: `node scripts/verify-static.mjs` → PASS (59 checks); `bash bench/run-tests.sh` → PASS 2 / FAIL 0 / SKIP 8.
- Docs corrected: `CURRENT_STATE.md` §3 now marks each rule ✓ with the measured counts; D-009 no longer claims layering enforcement from unrelated checks, and D-015 records the new boundary explicitly.
- Follow-up in the same round (D-016): the ownership table turned out to be incomplete in the same way — `checkLayering` had no row, and `checkCompositeActions` plus the three syntax sweeps were enforced but uncited. The table now has 19 rows covering all 18 guards, and `checkArchitectureMapPaths` fails in the reverse direction too: a guard without a row fails, naming the guard. Negative tests: (a) cite a renamed `checkDistParity` → FAIL; comment out a cited guard's call site → FAIL; gut the table → FAIL; (b) add `checkNewRule` without a row → FAIL; delete the syntax row → FAIL naming the three orphaned guards (5/5).

### Round 16 — Shell id/class contract enforcement
- Status: done
- Change (T14): the shell is three files (`index.html`, `shell.css`, `shell.js`) with no bundler, no types and no module system. A renamed element id is a silent null deref at boot; a class renamed on one side is a silent style loss; a CSS id rule left behind is dead weight. Nothing checked any of it.
- Guard: `checkShellContract` now asserts three directions — every `getElementById` target exists in `index.html`; every CSS id selector matches a real element; every `className` value applied by `shell.js` is styled by `shell.css`. Colour literals (`#eee`, `#fff`, …) are excluded from the CSS id scan so the check does not fire on hex.
- Negative tests (all failed closed): rename `mod-list` → `mods-list` in HTML only → FAIL (null deref reported); rename `.mod-name` → `.mod-label` in CSS only → FAIL; add `#ghost-panel` rule → FAIL (3/3).
- Audit result before the guard went in: 21 `getElementById` targets all resolve, 4 classes all styled, 0 dead id rules. One id (`#browse-code`) is referenced by neither JS nor CSS but is legitimate — it wraps the GitHub anchor.
- Verification: `node scripts/verify-static.mjs` → PASS (58 checks); `bash bench/run-tests.sh` → PASS 2 / FAIL 0 / SKIP 8.

### Round 15 — ADR index drift guard
- Status: done
- Change: ADRs live in `docs/adr/` and are indexed by hand in `docs/adr/README.md`. An unindexed decision is invisible to the next agent, and an index row whose file was renamed points at a dead end — the same failure class as the stale `CURRENT_STATE.md` fixed in round 14.
- Guard: `checkAdrIndex` fails in both directions (file without index row, index row without file). Negative tests: `0005-probe.md` written with no row → FAIL; a ghost `ADR-0009` row → FAIL (2/2).
- Verification: `node scripts/verify-static.mjs` → PASS (57 checks).

### Round 12 — Upstream-revision SSOT and shared source-tree precondition
- Status: done
- Change 1 (T10): the upstream repo+ref was declared **three times** — workflow `bundle` checkout, `prepare-cdda-source` composite action, and `scripts/build-local.sh`. Declared `CDDA_UPSTREAM_REPO`/`CDDA_UPSTREAM_REF` once in workflow `env:`; the composite action now takes `upstream-repo`/`upstream-ref` (required inputs); all four call sites plus the `bundle` checkout pass them. `build-local.sh` derives its clone URL from `CDDA_UPSTREAM_REPO` instead of owning a second copy.
- Change 2 (T11): seven `ci/*.sh` opened with the same hand-copied `if [ ! -f Makefile ]` block, already drifted into three variants (`Makefile`, `+data`, `+src`) with mismatched strictness — `build-shard.sh` and `tune-makefile.sh` need `src/` but never checked it. Extracted `ci/require-cdda-source.sh`; each script now declares only its real dependencies, so the missing `src`/`data` checks became enforced rather than assumed.
- Guard: `verify-static` gained `checkUpstreamRevisionSSOT` (repo/ref must be declared once; any re-hardcoded `CleverRaven/Cataclysm-DDA` or literal `0.I` fails; the workflow ref and `build-local.sh`'s fallback default must be equal) and `checkCddaSourcePrecondition` (helper must exist and define the function; no `ci/*.sh` may re-inline the block; at least 7 scripts must use it, so the guard cannot go vacuous).
- Negative tests (injected then reverted, all failed closed): workflow ref drifted to `0.H` → FAIL; `ci/link.sh` re-inlined the block → FAIL; helper deleted → FAIL; two scripts stopped calling the helper → FAIL (4/4).
- Behavioural tests in Git Bash: all 7 scripts exit 1 from a non-CDDA directory; `link.sh` and `build-shard.sh` were re-run with their argument checks satisfied to prove the shared precondition is actually reachable (previously masked by earlier arg errors). `prepare-data.sh` from a tree lacking `data/` reports `見つかりません: data`.
- Note: the helper is sourced, never executed, so it deliberately sets no shell options — inheriting `set -euo pipefail` into a caller would change its behaviour.
- Verification: `node scripts/verify-static.mjs` → PASS (54 checks), `node bench/asset_loader_test.js` → PASS (10 assertions), `node bench/ime_bridge_test.js` → PASS, `node scripts/sync-manual-workflow.mjs` → in sync.

## Current Deviation Status
- See `docs/architecture/DEVIATIONS.md` for evidence-backed register.
- Resolved/guarded: D-002, D-003 (first slice), D-004, D-005, D-006, D-008 baseline.
- Resolved (Round 10/11): D-001 (all job-agnostic setup now in composite actions), D-007 (ownership map + order invariants enforced), D-009 (local-action refs, declared env/input refs, patch manifest/order, config ownership), D-010 (config ownership map enforced).
- Remaining open: patch *merging* (needs emsdk + CDDA build), `data` job's gettext/jq install (different dependency set, intentional).

## Blocked / Needs Confirmation
- **Patch consolidation/merge**: Merging patch files or changing their order requires cloning upstream Cataclysm-DDA 0.I, `git apply`, and an emsdk 3.1.51/4.0.15 compile to validate. Ownership map, apply-order invariants, and the manifest↔disk guard are now in place, so the safe static work is complete. A full build loop (CI run or local emsdk install) is needed before any merge.
- **Destructive cleanup of `dist/` or `manual/`**: product/contract decision; both are kept under SSOT + sync guards.
- **`docs/measurements/` archival**: 153 KB `FACTS.md` plus 16 raw logs. Indexing is safe; deletion is a product/archival decision.
