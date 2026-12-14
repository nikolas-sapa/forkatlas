# forkatlas runbook — zero-credential matrix execution

State: harness validated end-to-end (2 live runs in data/runs/), driver committed.
No credentials anywhere. Cost per run: ~15-25 min wall, <$0.02 VM time, zero tokens.

## One matrix run (repeat per cell)

Matrix cells: tasks {cache-race, dirty-migrate} x factor {1, 2} x reps {1, 2} x arms {diverse, unguided} = 16 runs, ~2-3/day max under trial starts budget (75/day).

1. `node scripts/devin-run.mjs prepare --task cache-race` -> prints runId + sandboxId
2. Operator prime: `boat exec <sandboxId> 'cd /home/user/workspace/app && bash ../check.sh'` then read the failing code with a few execs (cat src files). Write a concise diagnosis to `data/runs/<runId>/diagnosis.txt`. DO NOT modify any files in the sandbox.
3. `node scripts/devin-run.mjs fork --run data/runs/<runId> --factor 2` (factor 1: skip fork, branches work... factor 1 = control: use single fork with sequential retries)
4. Per branch: spawn a fresh subagent (background) with prompt:
   - the diagnosis text (verbatim)
   - the strategy file content (fixtures/<task>/strategies/<name>.md)
   - "implement the fix inside sandbox <id> using only: boat exec <id> '<cmd>' (cwd /home/user/workspace/app). Do not modify tests/check/verify files. Iterate until check passes or 15 min."
   - strategy assignment: diverse arm = minimal-patch/root-cause/test-first by branch index; unguided = unguided.md for all
5. When all subagents report done: `node scripts/devin-run.mjs verify --run data/runs/<runId>`
6. `node scripts/export-ui-index.mjs` -> UI picks up the run

## Known driver bugs to fix first (2026-12-14 session)
- fork phase: ResponseError on fork call — investigate whether checkpoint() already stopped source and whether fork needs exact-state handling; check API error body
- idempotency key format must end in numeric attempt (fixed in driver)
- prepare is flaky-pass aware: baseline gate may reject a run, just retry

## Guards
- If checkpoint leaks (check passes pre-fork) driver aborts — rewrite prime discipline, don't count the run
- `boat list` must show 0 sandboxes after each run; if not: `boat stop <id>` each straggler
- Never exceed 2 concurrent sandboxes (trial cap) — serialize runs, never overlap
- Kill switch: labels run=<runId> on everything; `boat list --json` filter + stop

## After matrix
analysis script (VM-time/outcome correlation per cell), UI polish, README with limitations, video from real replay, publish public.
