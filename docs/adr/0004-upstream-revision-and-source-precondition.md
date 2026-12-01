# ADR-0004 — Single declaration of the upstream revision, and one source-tree precondition

- Status: Accepted
- Date: 2026-12-02

## Context

Two facts were duplicated in ways that had already caused drift, both discovered by scanning for
repeated blocks rather than by reading the tree:

1. **Which CDDA revision we build.** `CleverRaven/Cataclysm-DDA` + `0.I` appeared in the workflow's
   `bundle` job checkout, in the `prepare-cdda-source` composite action, and again in
   `scripts/build-local.sh`. Bumping the upstream tag is a routine, whole-product event, and it required
   three coordinated edits with no check that they agreed. A partial bump produces a bundle assembled from
   one revision and compiled from another.
2. **"Am I in a CDDA source tree?"** Seven `ci/*.sh` scripts opened with a hand-copied guard. It had drifted
   into three strictness variants: `Makefile`, `Makefile`+ `data/`, `Makefile`+ `src/`. Worse, the drift
   was *widening*: `build-shard.sh` and `tune-makefile.sh` cannot work without `src/` but never checked it,
   so the failure surfaced deeper as an obscure make error instead of a clear precondition failure.

## Decisions

- Upstream identity is declared **once**, in workflow `env:` as `CDDA_UPSTREAM_REPO` / `CDDA_UPSTREAM_REF`.
  The composite action takes required `upstream-repo` / `upstream-ref` inputs; every caller passes the env
  values, including the `bundle` job's own checkout.
- `scripts/build-local.sh` is a standalone entrypoint that cannot read workflow YAML, so it keeps an
  environment-overridable default. That default is *not* an independent declaration: `verify-static` fails
  unless it is string-equal to the workflow's `CDDA_UPSTREAM_REF`. Two literals, one enforced fact.
- The source-tree precondition lives in `ci/require-cdda-source.sh` as `cdda_require_source <deps...>`.
  Each script names only the paths it actually needs, so the declared requirement and the real requirement
  are the same statement.
- The helper sets **no shell options**. It is sourced by scripts that already set `set -euo pipefail`;
  setting them again inside a sourced file mutates the caller and would mask ordering effects.

## Alternatives considered

- **A single generated `versions.env` consumed by both CI and local scripts.** Rejected: GitHub Actions
  `env:` cannot read a file at parse time, so this would add a generation step and a new class of drift
  ("did you re-generate before pushing?"). The workflow `env:` is already the natural authority for CI.
- **Deleting `build-local.sh`'s default and requiring `CDDA_TAG` to be set.** Rejected: a bare
  `./scripts/build-local.sh` would stop working on a fresh clone, which is a real documented workflow.
- **A generic `ci/precondition.sh` that validates arbitrary paths.** Rejected as too shallow — the caller
  would still name the same paths, so the only thing gained is a file name.
- **Failing the guard when fewer than 7 scripts use the helper** — kept deliberately. Without a floor, the
  check passes vacuously the moment someone inlines one script back, which is the exact regression it exists
  to stop.

## Consequences / Migration

- Bumping upstream is now one edit in the workflow `env:`, plus `build-local.sh`'s default, which the guard
  forces to match. The composite action holds no revision knowledge.
- Seven scripts lose 4–5 lines each and gain an accurate dependency list; `build-shard.sh` and
  `tune-makefile.sh` now fail fast when `src/` is absent.
- Error messages unify on one string plus a list of what was missing, so log-scraping and docs stay valid.
- Deleting `ci/require-cdda-source.sh` would push 7 copies of the block back into the callers — it passes
  the Deletion Test and stays.

## Verification / Guard

`node scripts/verify-static.mjs`:
- `checkUpstreamRevisionSSOT` — repo/ref declared in the workflow; no other file may hardcode
  `CleverRaven/Cataclysm-DDA` or a literal `0.I`; workflow ref must equal `build-local.sh`'s default.
- `checkCddaSourcePrecondition` — helper exists and defines the function; no `ci/*.sh` re-inlines
  `if [ ! -f Makefile ]`; at least 7 scripts use the helper.

All four guards were exercised with injected violations and failed closed before being reverted.
