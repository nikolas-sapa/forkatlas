# forkatlas runbook — zero-credential matrix execution

State: harness validated end-to-end (2 live runs in data/runs/), driver committed.
No credentials anywhere. Cost per run: ~15-25 min wall, <$0.02 VM time, zero tokens.

## Post-verify pipeline (every cell)

After `verify` completes for a run:

1. `node scripts/backfill-history.mjs <runId>` — download per-branch command history (free, stopped sandboxes readable 7 days)
2. `node scripts/reconstruct-timelines.mjs <runId>` — synthesize real timestamps + events.ndjson into branches/N.json so the replay UI shows true wall-clock data instead of compressed synthetic timestamps
3. `node scripts/export-ui-index.mjs` — refresh the UI catalog
4. `node scripts/analyze.mjs` — updated matrix table

Verify-phase in driver already captures history automatically since 2026-12-14; backfill only needed for older cells.

## One matrix run (repeat per cell)

Matrix cells: tasks {cache-race, dirty-migrate} x factor {1, 2} x reps {1, 2} x arms {diverse, unguided} = 16 runs, ~2-3/day max under trial starts budget (75/day).

1. `node scripts/devin-run.mjs prepare --task cache-race` -> prints runId + sandboxId
2. Operator prime: `boat exec <sandboxId> 'cd /home/user/workspace/app && bash ../check.sh'` then read the failing code with a few execs (cat src files). Write a concise diagnosis to `data/runs/<runId>/diagnosis.txt`. DO NOT modify any files in the sandbox.
3. `node scripts/devin-run.mjs fork --run data/runs/<runId> --factor 2` (factor 1: skip fork, branches work... factor 1 = control: use single fork with sequential retries)
4. Per branch: spawn a fresh subagent (background) with prompt:
   - the diagnosis text (verbatim)
   - the strategy file content (fixtures/<task>/strategies/<name>.md)
   - "implement the fix inside sandbox <id> using ONLY boat exec. NEVER use any other boat subcommand — sandbox lifecycle is operator-controlled (cwd /home/user/workspace/app). Do not modify tests/check/verify files. Iterate until check passes or 15 min."
   - strategy assignment: diverse arm = minimal-patch/root-cause/test-first by branch index; unguided = unguided.md for all
5. When all subagents report done: `node scripts/devin-run.mjs verify --run data/runs/<runId>`
6. `node scripts/export-ui-index.mjs` -> UI picks up the run

## Fixed driver bugs (2026-12-14)
- checkpoint re-run on stopped source -> 409; now checkpoint state saved immediately, phase resumable
- idempotency key reuse across debugging attempts -> 409 idempotency_key_reused; keys now attempt-scoped
- fork raced snapshot finalization after checkpoint stop; 4x12s retry added
- baseline gate flaky-pass: race fixture sometimes passes; retry prepare, gate is correct

## Guards
- If checkpoint leaks (check passes pre-fork) driver aborts — rewrite prime discipline, don't count the run
- `boat list` must show 0 sandboxes after each run; if not: `boat stop <id>` each straggler
- Never exceed 2 concurrent sandboxes (trial cap) — serialize runs, never overlap
- Kill switch: labels run=<runId> on everything; `boat list --json` filter + stop

## After matrix
analysis script (VM-time/outcome correlation per cell), UI polish, README with limitations, video from real replay, publish public.
