# Current Architecture State

Live map of the system as it is now. Unlike `docs/ARCHITECTURE.md` (which explains *how* each mechanism
works and why), this file answers "what owns what, and what enforces it". Update it whenever a round moves
an ownership boundary; `verify-static` guards the file paths it names.

Date: 2026-12-02

## 1. System Shape

CDDA-broser is a **browser build/distribution kit** for Cataclysm: DDA 0.I. It does not contain the game
source. CI checks out upstream, applies local patches, builds WASM + data, bundles a static site, and
deploys it.

```mermaid
flowchart LR
  subgraph Repo[wrapper repo]
    P[patches/*.patch]
    C[ci/*.sh]
    A[.github/actions/*]
    W[.github/workflows/build-and-release.yml]
    S[shell/index.html + shell.css + profile.js + asset-cache.js + ime-bridge.js + shell.js + boot.js + persistence.js + mod-installer.js + error-reporting.js]
    M[mods/]
  end
  U[Upstream CDDA 0.I] -->|prepare-cdda-source| Build
  P -->|apply-patches.sh| Build
  C --> Build
  A --> Build
  W -->|orchestrates| Plan
  Plan --> Compile[compile shards]
  Plan --> Data[data pack]
  Compile --> Link[link wasm/js]
  Data --> Bundle
  Link --> Bundle
  S -->|stage-site.sh| Bundle
  Bundle --> Site[site/]
  Site --> Pages[GitHub Pages]
```

## 2. Ownership Map

Every row has exactly one authoritative location. "Enforced by" is the machine check that fails when the
boundary is violated; a row with no enforcement is documented knowledge only.

| Concern | Authoritative source | Enforced by |
|---|---|---|
| Job DAG, caches, artifacts, deploy | `.github/workflows/build-and-release.yml` | `checkWorkflowManualSync`, `checkWorkflowReferences`, `checkWorkflowScriptPaths` |
| Upstream repo + ref | workflow `env:` (`CDDA_UPSTREAM_REPO`/`CDDA_UPSTREAM_REF`) | `checkUpstreamRevisionSSOT` |
| Job-agnostic setup | `.github/actions/{prepare-cdda-source,setup-toolchain,ccache-setup}` | `checkLocalActionRefs`, `checkCompositeActions` |
| Module layering + cycles | `docs/architecture/CURRENT_STATE.md` §3 | `checkLayering` |
| Make variables | `ci/make-args.sh` | `checkConfigOwnership` (`CDDA_MAKE_*`) |
| Patch apply order | `ci/apply-patches.sh` `PATCHES` | `checkPatchManifest` |
| Patch responsibility / overlap / order invariants | `docs/architecture/PATCH_OWNERSHIP.md` | `checkPatchManifest` |
| Configuration keys | `docs/architecture/CONFIG_OWNERSHIP.md` | `checkConfigOwnership` |
| Per-player save path | `shell/profile.js` (`PROFILE_DEFAULT`, `profileHome`, `profileSaveRoot` exported via `CDDA_PROFILES`; `SAVE_DIR` file-private) | `checkProfilePathSSOT` |
| Shell script interfaces | `docs/architecture/SHELL_INTERFACES.md` + `window.CDDA_*` registries in `shell/*.js` (8/8 domains encapsulated since Round 54; `window.Module` is the one intentional global) | `checkShellInterfaces` |
| Emscripten asset base name | `shell/asset-cache.js` (`ASSET_BASE`/`ASSET_WASM`/`ASSET_DATA`/`ASSET_DATA_JS`) mirrored against `ci/make-args.sh` (`CDDA_TARGET_JS`/`_WASM`/`_DATA`/`_DATA_JS`), consumed via `CDDA_ASSETS` by `shell/boot.js` (and `assetTags[ASSET_DATA]` in `shell/shell.js` preRun), `ci/prepare-data.sh`, `ci/prepare-bundle.sh`, `ci/stage-site.sh` | `checkAssetNameSSOT` |
| Bench tier accounting | `bench/run-tests.sh` (run/skip lists) + `bench/run-all.sh` (`BROWSER_BENCHES`) vs the files in `bench/` | `checkBenchTierAccounting` |
| Patch shared-file overlap | `docs/architecture/PATCH_OWNERSHIP.md` overlap table | `checkPatchOverlapMap` |
| CI enforcement of the guards | `.github/workflows/build-and-release.yml` `plan` job | `checkVerifyStaticInCi` |
| Shell script self-directory resolution | `ci/`, `scripts/`, `bench/` shell scripts (one `BASH_SOURCE[0]` form) | `checkSelfDirResolution` |
| CDDA source-tree precondition | `ci/require-cdda-source.sh` | `checkCddaSourcePrecondition` |
| Build progress rendering | `ci/progress.sh` | `checkConfigOwnership` (`PROGRESS_INPLACE`) |
| Asset cache name | `shell/asset-cache.js` (`ASSET_BUNDLE_PREFIX`/`ASSET_META_CACHE` active scheme; `LEGACY_ASSET_CACHE`/`ASSET_CACHE_V1` legacy buckets deleted at boot) | `checkShellStorageKeys` |
| Runtime shell (profile UI, boot/settings/export, asset cache, mods, IME, errors) | `shell/shell.js` + `shell/profile.js` + `shell/boot.js` + `shell/persistence.js` + `shell/asset-cache.js` + `shell/ime-bridge.js` + `shell/mod-installer.js` + `shell/error-reporting.js` + `shell/shell.css` + `shell/index.html` | `checkShellContract`, `checkDistSync` |
| Shell ↔ C++ bridge names | `docs/architecture/CONFIG_OWNERSHIP.md` bridge table | `checkConfigOwnership`, `checkBridgeContract` |
| Site staging contract | `ci/stage-site.sh` | `checkShellContract` |
| Browser-side tracked snapshot | `dist/` (generated from `shell/`) | `checkDistSync` |
| Manual workflow copy | `manual/build-and-release.yml` (generated) | `checkWorkflowManualSync` |
| Beginner guide | `docs/BEGINNER_GUIDE.md` | `checkBeginnerGuidePointer` |
| Bench console runner | `bench/run-bench.js` (`--all` for full log) | `checkBenchRunnerSingle` |
| Repo-local verification | `scripts/verify-static.mjs` | itself |
| Syntax of every shell/Python/JS file in the repo | the files themselves (no separate source) | `checkBash`, `checkPython`, `checkNode` |
| Architecture-doc integrity (map paths, cited guards, ADR index) | `docs/architecture/CURRENT_STATE.md`, `docs/adr/README.md` | `checkArchitectureMapPaths`, `checkAdrIndex` |

## 3. Dependency Direction

The intended layering, top to bottom. Arrows point at the thing depended on; a file may only depend
*downward*. `verify-static` `checkLayering` enforces the rules marked ✓ (comments excluded from the scan,
so documentation may mention any path).

```
workflow  ->  composite actions  ->  ci/*.sh  ->  ci/make-args.sh, ci/progress.sh, ci/require-cdda-source.sh
ci/*.sh   ->  patches/, upstream source (never the reverse)          ✓ no reverse source of scripts/
shell/*   ->  nothing in ci/ or scripts/   (browser runtime is standalone)    ✓
bench/*   ->  shell/* (reads shell.js), never ci/                    ✓
scripts/  ->  ci/* (build-local.sh reuses the CI contract)           ✓ recorded, not blocked
```

The `ci/` sourced-helper graph is enforced acyclic (✓). Measured: 17 `ci/*.sh`, 16 source edges, 0 cycles.
A check that parses fewer than 10 edges fails loudly rather than passing vacuously.

Known deliberate exceptions: `scripts/build-local.sh` duplicates the *intent* of CI rather than calling the
workflow, because a standalone entrypoint cannot read workflow YAML; its upstream ref is forced to match.

## 4. State Ownership

| State | Owner | Persistence | Compatibility constraint |
|---|---|---|---|
| Profile name / profile list | `shell/profile.js` (`cdda_web_profiles`, `cdda_web_last_profile`) | localStorage | Keys are user-visible state; renaming loses profiles. |
| Game saves/config/mods | Upstream CDDA in IDBFS under `$HOME/.cataclysm-dda` | IndexedDB via Emscripten IDBFS | Shell sets `HOME`; patches own mount/sync. |
| Asset cache | `shell/asset-cache.js` (immutable `cdda-assets-bundle-v3-*` snapshots, active pointer in `cdda-assets-meta-v3`; `cdda-assets-v1`/`-v2` are legacy buckets deleted at boot) | Cache Storage | Must degrade safely offline; cache name is a version. |
| Build outputs | CI artifacts / `build/` / `site/` | ephemeral | Contract enforced by `ci/prepare-bundle.sh` + `ci/stage-site.sh`. |
| ccache / link cache | GitHub Actions cache | CI cache | Keys hash `ci/*.sh`, patches, runtime backend, emsdk version. |

## 5. Verification Baseline

- `node scripts/verify-static.mjs` — the repo-local gate (see its PASS line for the live check count).
  Each guard is proven fail-closed by `scripts/verify-negative-tests.mjs` (one trapped violation per
  guard, run as part of `bench/run-tests.sh`) and by the per-round records in `docs/progress/STATUS.md`.
- `bash bench/run-tests.sh` — aggregate entrypoint for the suites that need no CDDA source or emcc. Prints
  `SKIP` with a reason for everything it could not run, so "not run" never reads as "passed".
- `node bench/idbfs_sync_test.js` and `bench/*_test.py` — require a patched CDDA source tree; `run-tests.sh`
  skips them unless `CDDA_SRC` is set.
- `bash bench/run-all.sh` — emcc + Chromium measurement benches, a separate tier.
- Full build (emsdk + upstream compile) — not runnable locally; this is why patch merging stays blocked.

## 6. Task Pool

See `docs/architecture/TASK_POOL.md` for live status, and `docs/architecture/DEVIATIONS.md` for the
evidence-backed register of resolved and open deviations.
