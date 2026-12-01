# ADR-0002 — Shell asset SSOT and workflow setup composition

- Status: Accepted
- Date: 2026-12-01

## Context
Round 0-8 identified repeated workflow setup blocks, a drifting `dist/` snapshot, and a monolithic `shell/index.html` containing styles, runtime logic, and markup. These increased change-surface and drift risk for parallel agent work.

## Decisions
- Treat `shell/` as the authoritative browser shell source. `dist/` is a synced convenience snapshot guarded by `scripts/verify-static.mjs`.
- Extract workflow setup into local composite actions:
  - `.github/actions/prepare-cdda-source` — checkout CDDA source, apply patches, optional tune-makefile.
  - `.github/actions/setup-toolchain` — setup emsdk, prime JSPI SDL variants, conditional Binaryen swap.
- Extract reusable CI scripts for runner setup and site staging: `ci/prime-jspi-sdl.sh`, `ci/free-disk.sh`, `ci/configure-ccache.sh`, `ci/stage-site.sh`.
- Split `shell/index.html` into `shell/index.html` (markup/loader), `shell/shell.css`, and `shell/shell.js` while preserving load order and runtime hooks.

## Alternatives considered
- Keep inline workflow YAML duplication: rejected; high drift cost.
- Remove `dist/` entirely: deferred; current repo tracks it and users/tools may reference it. SSOT+guard is lower-risk.
- Convert shell to a bundler app: rejected; deployment contract is static files copied to build/site and repo has no bundler toolchain.

## Consequences / Migration
- Callers migrated: workflow/manual jobs, stage-site, build-local, dist sync, bench tests that read shell code.
- Old duplicated YAML/script blocks removed.
- Future shell/runtime changes should edit `shell/shell.css`/`shell/shell.js` and keep `index.html` as loader.

## Verification / Guard
- `node scripts/verify-static.mjs` checks syntax, workflow/manual parity, dist/shell parity, shell asset references, and composite action presence.
- `bash -n` for CI scripts; `node --check` for shell-adjacent bench tests; `run_verification` harness gate.