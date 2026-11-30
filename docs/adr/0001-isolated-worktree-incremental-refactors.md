# ADR-0001 — Isolated worktree and incremental verified refactor batches

- Status: Accepted
- Date: 2026-12-01

## Context
The `/goal` requests systematic architecture entropy reduction across the CDDA-broser codebase. The original repository at `C:\Users\hanap\Documents\GitHub\CDDA-broser` has pre-existing dirty/untracked changes unrelated to this task.

## Decision
- Perform all refactor work in `C:\Users\hanap\Documents\GitHub\CDDA-broser-arch` on branch `arch/entropy-reduction-baseline`.
- Do not modify or revert unrelated dirty files in the original repo.
- Make each valid improvement batch an independent commit after verification.
- Maintain progress, ADRs, and optimization task pool under `docs/progress`, `docs/adr`, `docs/architecture`.

## Alternatives considered
- Work directly in original repo: rejected due unrelated dirty state and risk of contaminating user changes.
- Large single refactor commit: rejected; conflicts with incremental, reviewable, reversible migration.

## Consequences / Migration
- All evidence and tracking artifacts live in the worktree and can be cherry-picked/reviewed as commits.
- Each refactor must include caller migration, deletion of replaced implementation, verification, and regression guard.

## Verification / Guard
- `git status --short --branch` in worktree before/after batches.
- Per-batch verification commands recorded in `docs/progress/STATUS.md`.
