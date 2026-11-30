# Current Architecture State (Baseline)

Date: 2026-12-01  
Repo: `C:\Users\hanap\Documents\GitHub\CDDA-broser-arch`  
Branch: `arch/entropy-reduction-baseline` @ `edadcc9`

## 1. System Shape

CDDA-broser is a **browser build/distribution kit** for Cataclysm: DDA 0.I. It does not contain the full CDDA game source; CI checks out upstream `CleverRaven/Cataclysm-DDA@0.I`, applies local patches, builds WASM/data, bundles static assets, and deploys to GitHub Pages.

```mermaid
flowchart LR
  subgraph Repo[CDDA-broser repo]
    P[patches/*.patch]
    C[ci/*.sh]
    W[.github/workflows/build-and-release.yml]
    S[shell/index.html + assets]
    M[mods/]
    D[docs/ + bench/]
  end
  U[Upstream CDDA 0.I source] -->|checkout in CI| Build
  P -->|apply-patches.sh| Build
  C --> Build
  W -->|orchestrates| Plan[plan]
  Plan --> Compile[compile shards]
  Plan --> Data[data pack]
  Compile --> Link[link wasm/js]
  Data --> Bundle[bundle]
  Link --> Bundle
  S --> Bundle
  M -->|copied by prepare-data.sh| Data
  Bundle --> Site[site/ artifact]
  Site --> Pages[GitHub Pages deploy]
```

## 2. Module / Responsibility Map

| Area | Files | Responsibility | Owner boundary | Notes |
|---|---|---|---|---|
| CI orchestration | `.github/workflows/build-and-release.yml` | Job DAG, caches, artifacts, deploy | Workflow | Duplicated setup blocks across jobs; embeds some policy inline. |
| Build config SSOT attempt | `ci/make-args.sh` | Make variables/env defaults | CI scripts | Good SSOT for make args; sourced by shard/build/link/fingerprint/prepare-bundle. |
| Patch application | `ci/apply-patches.sh` | Apply ordered patch set, Makefile tweaks | CI scripts | Owns patch order + some Makefile edits; couples to patch internals. |
| Build steps | `ci/shard-plan.sh`, `build-shard.sh`, `link-fingerprint.sh`, `link.sh`, `setup-binaryen.sh`, `tune-makefile.sh`, `progress.sh`, `verify-wasm.sh` | Compile/link/data-adjacent build mechanics | CI scripts | Generally cohesive shell modules; progress is cross-cutting. |
| Data/bundle | `ci/prepare-data.sh`, `ci/prepare-bundle.sh` | Pack game data/mods, assemble build dir | CI scripts | `prepare-bundle` validates final contract. |
| Runtime shell | `shell/index.html` | Profile selection, asset cache, mod install, IME bridge, error overlay, Emscripten Module hooks | Browser runtime | Large monolith (896 lines) with many responsibilities. |
| Static assets | `shell/Terminus.ttf`, `shell/favicon.ico`, `dist/*` | Font/icon and tracked dist snapshot | Runtime artifacts | `dist/` duplicates shell assets; drift risk. |
| Patches | `patches/cdda-0I-emscripten-*.patch` | Upstream CDDA behavior fixes/perf for Emscripten | Patch layer | Ordered, overlapping files; patch format encodes generated artifacts. |
| Local build | `scripts/build-local.sh` | Bare-metal local build | Dev workflow | **Drifts** from CI: no patches/tuning/bundle customization/profile-aware index. |
| Docs | `README.md`, `docs/*`, `README-はじめにお読みください.md` | User/dev/architecture/measurement docs | Documentation | Duplication and stale/generated sections. |
| Bench/tests | `bench/*` | Performance/regression probes | Verification | Mixed shell/python/js; some require patched CDDA source/Playwright/browser. |
| Manual workflow mirror | `manual/build-and-release.yml` | Manual replacement workflow | Ops fallback | **Drifts** from active workflow (missing JSPI/runtime_backend path). |

## 3. Dependency / Data Flow Facts

- **Workflow -> scripts**: every job checks out wrapper repo + CDDA source, applies patches; plan/compile/link also tune Makefile. Compile/link share cache/install/binaryen patterns.
- **make-args SSOT**: sourced by `build-shard.sh`, `link-fingerprint.sh`, `link.sh`, `prepare-bundle.sh`, `shard-plan.sh` (confirmed by source scan).
- **progress**: sourced by build/link/data scripts (`progress.sh`).
- **Bundle contract**: `ci/prepare-bundle.sh` requires `cataclysm-tiles.data{,.js}`, `cataclysm-tiles.js`, `cataclysm-tiles.wasm`, `build-data/web/index.html`, `data/font/Terminus.ttf`, `data/cataicon.ico`; outputs `build/*` including `favicon.ico`.
- **Shell replacement**: workflow bundle job copies `shell/index.html` over `cdda/build/index.html` and greps for `showLoadProgress`, `compositionstart`, `compositionupdate`.
- **Patch order**: `ci/apply-patches.sh` defines authoritative order; 10 patch files on disk all listed. Two patches have no `diff --git` headers in grep-friendly form? audit shows `activity-perf`, `input-queue`, `mod-finalize-yield`, `runtime-efficiency` had empty file list from quick parser; needs manual confirmation before refactor.

## 4. State Ownership

| State | Owner | Persistence | Notes |
|---|---|---|---|
| Player profile name | `shell/index.html` localStorage key `cdda_profile`/profile list | Browser localStorage | UI+runtime owns; must remain compatible. |
| Game saves/config/mods | Upstream CDDA in IDBFS under `$HOME/.cataclysm-dda` | IndexedDB via Emscripten IDBFS | Shell sets HOME/profile; patch owns mount/sync behavior. |
| Asset cache | `shell/index.html` Cache Storage / fetch logic | Cache Storage | Shell-only optimization; should degrade safely. |
| Build outputs | CI artifacts / `build/` | ephemeral/artifact | Contract defined by bundle script/workflow. |
| ccache / link cache | GitHub Actions cache | CI cache | Keys include patches/scripts/runtime/backend/version. |

## 5. Duplicate Implementations / Parallel Variants

| ID | Duplication | Evidence | Risk | Candidate direction |
|---|---|---|---|---|
| D1 | **Workflow setup duplication** | 4x "Prime JSPI SDL dependency variants", 3x "Tune web memory for 4GB devices", 2x install/free-disk/ccache/binaryen setup blocks in workflow | Drift when adding backend/toolchain steps | Extract composite action or reusable workflow/script wrapper with explicit inputs; keep job semantics. |
| D2 | **Active workflow vs manual workflow drift** | `.github/workflows/build-and-release.yml` has `runtime_backend`/JSPI/emsdk 4.0.15 path; `manual/build-and-release.yml` lacks it | Manual recovery path stale; user-followed manual gives different behavior | Generate/manual sync guard or single-source template/check. |
| D3 | **shell/index.html vs dist/index.html divergence** | both tracked; dist differs (858 diff lines, older feature set) | Unclear SSOT; accidental edits to wrong file | Define shell as source, dist as generated artifact or remove from source control with explicit generation path. |
| D4 | **README-はじめにお読みください.md identical to docs/BEGINNER_GUIDE.md** | byte-identical | Double maintenance | Replace one with stub/symlink-equivalent note or generated copy; pick SSOT. |
| D5 | **Local build path vs CI build path** | `scripts/build-local.sh` lacks patch application, tune-makefile, data pipeline specifics, shell replacement, profile-aware index note only echoed | Local builds not representative; behavior drift | Route local script through same CI scripts/make-args where safe, or clearly mark unsupported and reduce scope. |
| D6 | **Docs contain stale/generated measurement bulk in repo** | `docs/measurements/FACTS.md` 3106 lines tracked; raw logs under `docs/measurements/raw/` | High context/maintenance cost; unclear authority | Keep but index/split by active relevance; avoid moving without evidence. |

## 6. Tech/Approach Variants

| Area | Variants | Notes |
|---|---|---|
| Script languages | bash (ci), python/js/mjs/c (bench), node inline scripts | Acceptable by domain; needs clear ownership. |
| Test execution | `node --check`, `python -m py_compile`/ast, bash -n, bespoke bench runners, browser Playwright | No single verification entrypoint for repo-level checks. |
| Workflow variants | asyncify vs jspi backend; O1/O2 link_opt; sharded compile | Intentional; should be normalized through shared setup helpers. |
| Distribution artifacts | `build/` (CI), `dist/` (tracked), `site/` staged | Artifact lifecycle unclear. |

## 7. Norm Deviations / Entropy Smells

| ID | Deviation | Evidence | Severity | Initial hypothesis |
|---|---|---|---|---|
| N1 | Tracked generated/stale distribution snapshot | `dist/index.html` tracked, diverges from `shell/index.html` | High | Make `shell/` SSOT; either generate dist in CI/release or stop tracking dist; add guard. |
| N2 | Duplicate workflow source of truth | `manual/build-and-release.yml` stale vs active workflow | High | Add automated diff/check or generate manual from workflow; document intentional delta if any. |
| N3 | Monolithic browser shell | `shell/index.html` 896 lines: styles, asset cache, mod install, IME bridge, profile UI, Module hooks, error handling all inline | Med | Extract JS/CSS into files with clear interfaces; keep deployment simple/static. |
| N4 | Local/CI behavior drift | `scripts/build-local.sh` omits patch/tune/bundle/profile-aware shell | Med | Reuse `ci/*` scripts; align flags with `make-args.sh`. |
| N5 | Repeated workflow boilerplate | setup/emsdk/binaryen/ccache/free-disk repeated | Med | Composite action/local reusable action in `.github/actions/` or script wrappers. |
| N6 | Doc duplication | Beginner guide duplicated in two paths | Low | Single source + pointer file. |
| N7 | Missing repo-level verification command | No package.json/scripts; `run_verification` may be meaningless | Med | Add lightweight `scripts/verify.sh` or document `run_verification` equivalent; wire checks. |
| N8 | Bench runner portability debt | `bench/run-all.sh` uses bash; Windows dev env has Git Bash but not on PATH as `bash` by default | Low | Document invocation; maybe add node wrapper later. |

## 8. Verification Baseline

Executed locally (Windows, Git Bash at `C:\Program Files\Git\bin\bash.exe`):

- `bash -n ci/*.sh bench/run-all.sh scripts/build-local.sh` — **PASS**.
- `python -m py_compile bench/*.py` — **PASS**.
- `node --check` for `bench/*.js` — **PASS**.
- Not run: browser/Playwright benches, CDDA-patched-source-dependent bench tests, full workflow build (requires emsdk/upstream source/CI environment).

## 9. Initial Task Pool

See `docs/architecture/TASK_POOL.md`. Highest-value first candidates: N1/N2/N7/N5/N4/N3, chosen by total complexity and risk.
