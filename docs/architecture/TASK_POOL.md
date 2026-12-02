# Optimization Task Pool

Scoring: Impact (H/M/L), Confidence (H/M/L), Effort (S/M/L), Risk (Low/Med/High).  
Priority favors high impact/confidence, low effort/risk, and deletion/SSOT gains.

## Active Pool

| ID | Area | Problem | Evidence | Proposed direction | Impact | Effort | Risk | Status |
|---|---|---|---|---|---|---:|---|---|
| T1 | Build artifacts | `dist/` tracked snapshot drifts from `shell/` SSOT | `dist/index.html` differs from `shell/index.html`; same favicon/font; dist stale since older commits | Made `shell/` SSOT; synced `dist/`; added `scripts/sync-dist.mjs`, `dist/README.md`, and verify-static drift guard. | H | M | Med | Done (Round 3) |
| T2 | CI workflow | `manual/build-and-release.yml` drifts from active workflow | Missing `runtime_backend`, JSPI, emsdk version env, prime SDL variants | Synced manual from workflow; added `scripts/sync-manual-workflow.mjs` and verify-static guard. | H | S | Low | Done (Round 2) |
| T3 | Verification | No repo-level verification entrypoint | No package scripts; checks ad hoc | Add `scripts/verify-static.mjs` (bash -n, py_compile, node --check) as repo-local baseline. | H | S | Low | Done (Round 1) |
| T4 | CI workflow | Repeated setup steps across jobs | 4x JSPI prime, 3x tune-makefile, 2x ccache/install/free-disk/binaryen patterns | Extracted `ci/prime-jspi-sdl.sh`, `ci/free-disk.sh`, `ci/configure-ccache.sh`, `ci/stage-site.sh`; added composite actions `prepare-cdda-source`, `setup-toolchain`, `ccache-setup`; migrated all workflow+manual callers. Remaining duplication is only the `data` job's gettext/jq install, which has a different dependency set. | M | M | Med | Done (Round 10) |
| T5 | Local build | `scripts/build-local.sh` drifts from CI contract | No patches/tune/make-args/prepare-bundle/profile-aware shell | Reused `ci/apply-patches.sh`, `ci/tune-makefile.sh`, `ci/make-args.sh`, and installed profile-aware shell index. | M | M | Med | Done (Round 5) |
| T6 | Docs | Beginner guide duplicated | README-はじめにお読みください.md byte-identical to docs/BEGINNER_GUIDE.md | Made `docs/BEGINNER_GUIDE.md` canonical; replaced root file with pointer; added verify-static guard. | L | S | Low | Done (Round 4) |
| T7 | Runtime shell | `shell/index.html` monolith | 896 lines, multiple responsibilities | Extracted inline CSS/JS to `shell/shell.css` and `shell/shell.js`, kept `index.html` as loader with stable order/defer; updated dist sync/guards and stage-site asset copy/validation. | M | L | Med | Done (Round 9) |
| T8 | Patch layer | Patch files include generated/minified hunks and overlapping concerns | large patches, overlapping files like sdltiles.cpp/input_context.cpp | Added `docs/architecture/PATCH_OWNERSHIP.md` (order, responsibilities, shared-file overlap, Deletion Test) plus `verify-static` guards for manifest↔disk parity and order invariants. Patch merging remains blocked: needs emsdk + patched-CDDA build verification. | M | L | High | Done (mapping+guards) / Blocked (merge) |
| T9 | Docs/measurements | Large tracked measurement logs/facts | `docs/measurements/FACTS.md` 3106 lines, many raw logs | Index and archival policy; avoid destructive deletion without product decision. | L | M | Med | Blocked-candidate |
| T10 | Build config | Upstream CDDA repo+ref declared in 3 places (workflow, `prepare-cdda-source`, `build-local.sh`) | `CleverRaven/Cataclysm-DDA` + `0.I` in workflow `bundle` checkout and the composite action; `build-local.sh` cloned its own URL | Declared `CDDA_UPSTREAM_REPO`/`CDDA_UPSTREAM_REF` once in workflow `env:`; composite action takes `upstream-repo`/`upstream-ref` inputs; all 4 callers + `bundle` checkout pass them; `build-local.sh` builds its URL from `CDDA_UPSTREAM_REPO`. `verify-static` fails on any re-hardcoded owner/repo/ref and on drift between the workflow ref and `build-local.sh`'s default. | H | S | Low | Done (Round 12) |
| T11 | CI scripts | Same CDDA source-tree precondition hand-copied into 7 `ci/*.sh` in 3 already-drifted variants | `if [ ! -f Makefile ]` / `+data` / `+src` blocks in build-shard, link, shard-plan, tune-makefile, prepare-bundle, prepare-data, apply-patches | Extracted `ci/require-cdda-source.sh` (`cdda_require_source <deps...>`); all 7 scripts source it and declare only their real deps, so `src`/`data` requirements became enforced instead of assumed. `verify-static` fails if any script re-inlines the block or if fewer than 7 use it. | M | S | Low | Done (Round 12) |
| T12 | Bench harness | `run-bench.js` and `run-bench-all.js` are the same 21-line runner differing only in one console filter | Both files byte-identical except the `console` handler; `bench/run-all.sh` (the only production caller) used `run-bench-all.js`, so the documented runner was the unused one | Folded full-log behaviour into `run-bench.js --all`, migrated both `run-all.sh` call sites, deleted the duplicate. `verify-static` fails if more than one `bench/run-bench*.js` exists or if `run-all.sh` names a deleted runner. | M | S | Low | Done (Round 13) |
| T13 | Verification | `run-all.sh` is the only entrypoint but covers only the `*.c` benches; the `*_test.{js,py}` suites had no aggregate runner | 9 test files vs 12 `*.c` benches; static tests were invoked by name ad hoc | `bench/run-tests.sh` runs the runnable tier and prints `SKIP  <case>  (reason)` for the rest, exiting 1 on any FAIL. `checkBash` no longer hardcodes `bench/run-all.sh`; it syntax-checks every `bench/*.sh`. | M | S | Low | Done (Round 14) |
| T14 | Runtime shell | The id/class contract between `shell/index.html`, `shell.css` and `shell.js` is unenforced | 23 ids, 21 `getElementById` targets, 4 `className` values, no bundler/types/modules; a rename on one side is a silent null deref or silent style loss | `checkShellContract` asserts all three directions (JS id ⊆ HTML id, CSS id rules match something, JS classes are styled). Colour literals are excluded from the CSS id scan. | M | S | Low | Done (Round 16) |
| T15 | Architecture | `CURRENT_STATE.md` §3 declared a dependency direction that nothing checked; D-009 claimed layering enforcement on the strength of action-ref/config/patch checks, which never test layering | 17 `ci/*.sh` + 16 source edges + `shell/` + `bench/` scanned; zero checks inspected source/source or source/require edges | `checkLayering` enforces four rules — no `ci/*.sh` sources `scripts/`, no `shell/*` references `ci/` or `scripts/` (comments stripped), no `bench/*` requires `ci/`, and the `ci/` sourced-helper graph is acyclic (DFS). Fails loudly below 10 parsed edges so it cannot pass vacuously. | M | S | Low | Done (Round 17) |
| T16 | Architecture map | The ownership table was neither complete nor verified: enforced rules with no row, cited guard names never checked against reality | 18 guards vs 19 rows; 4 guards enforced but unrowed at audit time | A rule enforced in code but missing from the map looks ungoverned; a renamed guard keeps a stale row reading as enforced | Table completed (18/18 guards cited); `checkArchitectureMapPaths` now asserts both directions with a 5-citation floor. | M | S | Low | Done (Round 17) |
| T17 | CI contract | Workflow + composite actions name 15 repo paths that nothing verified | All references use the `./`/`../` form relative to a job `working-directory` inside the CDDA checkout, so a repo-relative check sees nothing | Renaming a `ci/*.sh` breaks only CI, discovered on a runner on the next push | `checkWorkflowScriptPaths` resolves each reference by basename in its owning directory across the workflow and all `action.yml`, floor 10 refs. | M | S | Low | Done (Round 18) |

## Deletion Candidates (require evidence before action)

- `dist/` tracked snapshot if unused by deployment/users; confirm GitHub Pages deploys `site/` from build artifact, not `dist/`.
- `manual/build-and-release.yml` if no human workflow uses it; otherwise keep but make generated/synced.
- Duplicate beginner guide file body.

## Execution Order (initial)

1. **T3 Verification baseline entrypoint** — enables fast guards for all later rounds.
2. **T2 Manual workflow sync guard/update** — clear SSOT, low risk.
3. **T1 Dist/shell SSOT** — removes artifact ambiguity; verify deployment contract.
4. **T6 Doc duplication** — easy deletion/consolidation.
5. **T4 Workflow setup dedupe** — medium, needs careful YAML/action validation.
6. **T5 Local build alignment** — medium, reuse CI scripts.
7. **T7 Shell modularization** — larger, after guards.

This order may change when evidence shows different total complexity.
