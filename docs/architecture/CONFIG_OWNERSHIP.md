# Config Ownership Map

Date: 2026-12-02. One authoritative source per configuration key, plus the module allowed to consume it.

**Enforcement**: `node scripts/verify-static.mjs` (`checkConfigOwnership`) fails when a configuration key
appears in `ci/`, `scripts/`, `shell/` or `.github/` but is not listed here, when the declared owner path
does not exist, or when the owner no longer mentions the key. Adding a key therefore requires declaring its
owner — the map cannot silently rot.

## Build / CI configuration

| Key | Authoritative source | Kind | Consumed by |
|---|---|---|---|
| `CDDA_RUNTIME_BACKEND` | `.github/workflows/build-and-release.yml` | workflow env | `ci/tune-makefile.sh`, `setup-toolchain` action |
| `CDDA_BASE_URL` | `.github/workflows/browser-measurement.yml` | workflow env | same workflow (artifact base URL) |
| `CDDA_SCENARIO` | `.github/workflows/browser-measurement.yml` | workflow input env | same workflow (scenario selection) |
| `CDDA_RENDERER` | `.github/workflows/browser-measurement.yml` | workflow input env | same workflow (renderer selection) |
| `CDDA_POPULATION` | `.github/workflows/browser-measurement.yml` | workflow input env | same workflow (monster population) |
| `CDDA_UPSTREAM_REPO` | `.github/workflows/build-and-release.yml` | upstream repository | `prepare-cdda-source` action |
| `CDDA_UPSTREAM_REF` | `.github/workflows/build-and-release.yml` | upstream git ref (bump here only) | `prepare-cdda-source` action |
| `CDDA_EMSDK_VERSION` | `.github/workflows/build-and-release.yml` | workflow env | `setup-toolchain` action, plan cache key |
| `CDDA_LINK_OPT` | `.github/workflows/build-and-release.yml` | workflow input | `ci/tune-makefile.sh`, `ci/link.sh`, `ci/link-fingerprint.sh`, `scripts/build-local.sh` |
| `CDDA_LAZY_DATA_EXCLUDE` | `ci/prepare-data.sh` | env flag (default 0) | `ci/prepare-data.sh` (change #48 experiment) |
| `CDDA_LAZY_MODS` | `ci/prepare-data.sh` | env flag (default 0) | `ci/prepare-data.sh` (change #51 experiment) |
| `CDDA_MEMORY64` | `.github/workflows/build-and-release.yml` | workflow env (experiment, default off) | `ci/tune-makefile.sh` (change #64) |
| `CDDA_SIMD` | `.github/workflows/build-and-release.yml` | workflow env (experiment, default off) | `ci/tune-makefile.sh` (change #74) |
| `CDDA_MAKE_ARGS` | `ci/make-args.sh` | make argument array | `ci/build-shard.sh`, `ci/link.sh`, `ci/shard-plan.sh`, `ci/link-fingerprint.sh`, `ci/prepare-bundle.sh`, `scripts/build-local.sh` |
| `CDDA_MAKE_JOBS` | `ci/make-args.sh` | make parallelism | `ci/build-shard.sh`, `ci/link.sh` |
| `CDDA_TARGET_JS` | `ci/make-args.sh` | artifact name | `ci/link.sh`, `ci/prepare-bundle.sh`, `ci/stage-site.sh`, `scripts/build-local.sh` |
| `CDDA_TARGET_WASM` | `ci/make-args.sh` | artifact name | `ci/link.sh`, `ci/prepare-bundle.sh`, `ci/stage-site.sh` |
| `CDDA_TARGET_DATA` | `ci/make-args.sh` | artifact name | `ci/prepare-data.sh`, `ci/prepare-bundle.sh`, `ci/stage-site.sh` |
| `CDDA_TARGET_DATA_JS` | `ci/make-args.sh` | artifact name | `ci/prepare-data.sh`, `ci/prepare-bundle.sh`, `ci/stage-site.sh` |
| `CDDA_PROFILE_NAMES` | `.github/workflows/build-and-release.yml` | workflow env | `ci/tune-makefile.sh` |
| `CDDA_TARGET_JS_JSPI` | `ci/make-args.sh` | artifact name (JSPI glue) | `ci/prepare-bundle.sh`, `ci/stage-site.sh` |
| `CDDA_TARGET_WASM_JSPI` | `ci/make-args.sh` | artifact name (JSPI wasm) | `ci/prepare-bundle.sh`, `ci/stage-site.sh` |
| `CDDA_OBJ_DIR` | `ci/make-args.sh` | object output dir | `ci/build-shard.sh`, `ci/link.sh` |
| `CDDA_BINARYEN_VERSION` | `ci/setup-binaryen.sh` | pinned toolchain version | `ci/link-fingerprint.sh` (cache key) |
| `CDDA_BINARYEN` | `ci/setup-binaryen.sh` | binaryen archive URL | `ci/setup-binaryen.sh` |
| `CDDA_BINARYEN_SHA256` | `ci/setup-binaryen.sh` | download integrity | `ci/setup-binaryen.sh` |
| `CDDA_TMPDIR` | `ci/setup-binaryen.sh` | scratch dir | `ci/setup-binaryen.sh` |
| `CDDA_INLINE_LIMIT` | `ci/tune-makefile.sh` | emscripten inline limit | `ci/tune-makefile.sh` |
| `CDDA_LINK_EXPECT_SEC` | `ci/link.sh` | progress estimate only | `ci/link.sh` |
| `CCACHE_MAX_SIZE` | `.github/actions/ccache-setup/action.yml` | cache budget | `ci/configure-ccache.sh` |
| `PROGRESS_INPLACE` | `ci/progress.sh` | log rendering mode | `ci/progress.sh` |
| `CDDA_TAG` | `scripts/build-local.sh` | local upstream ref (must equal `CDDA_UPSTREAM_REF`) | `scripts/build-local.sh` |
| `GITHUB_STEP_SUMMARY` | `.github/workflows/build-and-release.yml` | runner-provided | `ci/progress.sh` |

## Runtime configuration (browser shell)

| Key | Authoritative source | Kind | Consumed by |
|---|---|---|---|
| `CDDA_PROFILE` | `shell/profile.js` | runtime global | `shell/shell.js`, `shell/boot.js`, `shell/mod-installer.js` |
| `CDDA_PROFILES` | `shell/profile.js` | runtime global (registry) | `shell/shell.js`, `shell/boot.js`, `shell/mod-installer.js`, `shell/persistence.js` |
| `CDDA_DATA_VERSION` | `shell/shell.js` | runtime env | `shell/shell.js`, patched C++ cache keys |
| `CDDA_ON_STORAGE_PERSIST` | `shell/persistence.js` | runtime global | invoked from persistence.js itself (boot.js via `CDDA_PERSISTENCE.requestStorageProtection`) |
| `CDDA_ASSETS` | `shell/asset-cache.js` | runtime global (registry) | `shell/boot.js`, `shell/shell.js`, `shell/mod-installer.js` |
| `CDDA_BOOT` | `shell/boot.js` | runtime global (registry) | `shell/profile.js`, `shell/persistence.js`, `shell/mod-installer.js` |
| `CDDA_SHELL` | `shell/shell.js` | runtime global (registry) | `shell/boot.js`, `shell/asset-cache.js`, `shell/mod-installer.js`, `shell/error-reporting.js`, `shell/profile.js`, `shell/ime-bridge.js` |
| `Module` | `shell/shell.js` | runtime global (Emscripten contract) | generated glue, `shell/boot.js`, `shell/error-reporting.js`, `shell/mod-installer.js`, `shell/profile.js`, `shell/persistence.js` |
| `CDDA_ERRORS` | `shell/error-reporting.js` | runtime global (registry) | `shell/shell.js`, `shell/boot.js`, `shell/ime-bridge.js` |
| `CDDA_MODS` | `shell/mod-installer.js` | runtime global (registry) | `shell/boot.js` |
| `CDDA_PERSISTENCE` | `shell/persistence.js` | runtime global (registry) | `shell/shell.js`, `shell/boot.js`, `shell/mod-installer.js` |
| `CDDA_ACTIVITY_FAST` | `shell/profile.js` | runtime global | patched C++ (browser-runtime patch) |

## Shell ↔ C++ bridge contract

These names cross the JavaScript/C++ boundary. The **shell side owns the handler**; the patched C++ only emits
the call. `ci/apply-patches.sh` greps for both sides after patching, so a rename on one side fails the build.

| Key | Authoritative source | Emitted by |
|---|---|---|
| `CDDA_ON_IDBFS_MOUNTED` | `shell/persistence.js` | patched `src/main.cpp` |
| `CDDA_ON_IDBFS_SYNC_STATE` | `shell/persistence.js` | patched `src/main.cpp` |
| `CDDA_ON_IDBFS_ERROR` | `shell/persistence.js` | patched `src/main.cpp` |
| `setFsNeedsSync` | patched `src/main.cpp` (defines) | called from `shell/mod-installer.js` |
| `CDDA_SET_TEXT_INPUT` | `shell/ime-bridge.js` | patched `src/sdltiles.cpp` |
| `cdda_web_wants_ime` | patched `src/sdltiles.cpp` (defines) | patched C++ text-input notification |
| `cddaImeState` | `shell/ime-bridge.js` (defines) | read by patched `src/sdltiles.cpp` IME bridge |

## Notes

- `CDDA_MAKE_ARGS` is the single source for make variables (`NATIVE`, `TILES`, `RELEASE`, `CCACHE`, …). No
  workflow or script may pass those flags inline; the ccache key already hashes `ci/*.sh`.
- Workflow `env:` values are the only place CI-level configuration is declared. `verify-static` also fails when a
  `${{\ env.X }}` or `${{\ inputs.X }}` expression is not declared.
