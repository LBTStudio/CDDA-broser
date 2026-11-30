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
- Status: in progress
- Deliverables: current-state map, dependency/ownership map, duplication/deviation list, task pool, ADR index.

## Blocked / Needs Confirmation
- None yet. Product/major architecture/destructive migration decisions will be recorded here and other independent tasks continued.
