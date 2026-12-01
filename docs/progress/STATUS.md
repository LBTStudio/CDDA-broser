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
| `run_verification` | tool | PASS | Harness gate (`npm --prefix Documents/GitHub/opencode-control-plane test`, 49/49 suites). Not a CDDA-broser product test; repo-specific static checks above are the direct baseline. |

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

## Current Deviation Status
- See `docs/architecture/DEVIATIONS.md` for evidence-backed register.
- Resolved/guarded: D-002, D-003 (first slice), D-004, D-005, D-006, D-008 baseline.
- Partially resolved: D-001 (workflow setup duplication reduced; job-specific install/cache patterns remain).
- Open/high-risk: D-007 patch-layer ownership/overlap; D-009 enforceable architecture constraints; D-010 config ownership map.

## Blocked / Needs Confirmation
- **D-007 (patch layer refactor)**: Consolidating/reordering patch files risks build/runtime regressions and requires upstream CDDA source + emsdk build to fully validate. I can continue with low-risk ownership mapping and invariant guards, but not safely delete/merge patch implementations without a full build artifact verification environment.
- **D-010 destructive cleanup candidates**: removing `dist/` or `manual/` would be a product/contract decision because external users/tools may rely on them; currently kept with SSOT/sync guards.
