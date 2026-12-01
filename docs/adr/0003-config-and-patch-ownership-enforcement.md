# ADR-0003 — Machine-enforced config and patch ownership SSOT

- Status: Accepted
- Date: 2026-12-02

## Context
Round 0 documented duplication and drift, but the register was prose. Two classes of knowledge had no
authority and no enforcement:

1. **Configuration keys.** `CDDA_*` values were spread across workflow `env:`, `ci/*.sh`, `scripts/*.sh`, and
   `shell/shell.js`. Nothing declared which file owns a key, so a rename or a new key could silently fork the
   meaning. The shell↔C++ bridge names (`CDDA_ON_IDBFS_MOUNTED`, `CDDA_SET_TEXT_INPUT`, `cdda_web_wants_ime`)
   were the worst case: they cross the JavaScript/C++ boundary, so drift shows up as a runtime failure.
2. **Patch layer.** `ci/apply-patches.sh` held the authoritative order in a bash string, and 11 of 28 touched
   files are reachable by more than one patch (`src/sdltiles.cpp` by four). The order is load-bearing — patches
   are line-anchored against pristine upstream CDDA — but that fact lived only in comments.

## Decisions
- `docs/architecture/CONFIG_OWNERSHIP.md` declares exactly one owning file per configuration key, including the
  bridge contract table (shell owns the handler, patched C++ emits the call).
- `docs/architecture/PATCH_OWNERSHIP.md` records apply order, per-patch responsibility, shared-file overlap, and
  the order invariants in a machine-readable form (`| `a` precedes `b` |`).
- `ci/apply-patches.sh` stays the SSOT for *what is applied*; the docs are a map, not a second authority.
  `verify-static` cross-checks both, so the two cannot diverge.
- `.github/actions/ccache-setup` absorbs the last job-agnostic setup triad (install → restore → configure) that
  was duplicated verbatim between the `compile` and `link` jobs.

## Alternatives considered
- **Prose-only ownership docs.** Rejected: an unenforced map rots, and the entropy returns silently.
- **A single config module for all `CDDA_*` values.** Rejected: they are consumed by bash, YAML, and browser JS
  with different lifetimes. A shared module would add a translation layer without removing a caller.
- **Merging patch files to remove overlap.** Rejected for now: patches are line-anchored against pristine
  upstream, so merging shifts every later hunk. `PATCH_OWNERSHIP.md` records this as blocked pending a full
  emsdk + CDDA build.
- **Extracting the `data` job's `gettext jq` install into the ccache action.** Rejected: different dependency set;
  a parameterised "installer" action would be a shallow module whose interface is as complex as its body.

## Consequences / Migration
- Adding a `CDDA_*` key now requires declaring its owner in `CONFIG_OWNERSHIP.md`; the build fails otherwise.
- Changing patch order now requires updating the invariants table, which fails the guard if the bash order and
  the documented invariants disagree.
- `compile` and `link` lose 4 inline steps total; ccache key differences survive as action inputs, so per-job
  cache separation is unchanged.
- Deleting `ccache-setup`, `prepare-cdda-source`, or `setup-toolchain` would push their bodies back into every
  caller — they pass the Deletion Test and stay.

## Verification / Guard
`node scripts/verify-static.mjs` (51 checks): `checkConfigOwnership`, `checkPatchManifest` (manifest↔disk parity,
duplicates, documented order invariants), `checkLocalActionRefs`, `checkWorkflowReferences`. Each was exercised
with an injected violation and failed closed before being reverted.
