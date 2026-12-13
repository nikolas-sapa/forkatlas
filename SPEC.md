# forkatlas — Technical Spec

Status: v0.1, 2026-12-13. Author: Nikolas Sapalidis. This is the build contract. Deviations must be noted in README limitations.

## 1. What this is

An open-source harness + measured study answering: **at what branch factor does forking a coding agent into parallel VM universes stop buying time and start buying only correlated failure?**

One repo, two deliverables:

1. **Harness** — TypeScript CLI that runs branching experiments on Boat (boat.dev) VMs using the official `@boatdev/sdk`.
2. **Study** — a fixed experiment matrix over fixture tasks, published raw data, static replay UI.

Non-goals: a product, a Boat critique, SWE-bench leaderboard entry, scale spectacle, production reliability claims.

## 2. Core flow (one experiment run)

```
prepare(source)   create sandbox, upload fixture, run setup.sh, verify baseline failure reproduces
prime             prompt agent with fixtures/<task>/prompt.md, wait for turn completion
checkpoint        exec check command -> confirm decision-point state; stop sandbox (exact snapshot)
branch            for i in 1..N: fork (idempotency-key, ttl<=1800s, labels run=<id>,branch=<i>)
                  then resume SAME conversation with strategy prompt for branch i
collect           per branch: wait for turn completion or timeout; capture git diff + file-tree hash
verify            per branch: fresh verification sandbox from ORIGINAL prepared source,
                  apply branch patch, inject hidden tests, run verify.sh -> verdict JSON
teardown          stop/delete everything tagged with run id
```

Baseline arm (branch factor 1): no forking, sequential retries in one sandbox, same total attempt budget.

## 3. Safety invariants (hard requirements)

- Every fork: `ttlSeconds <= 1800`, idempotency key = `<runId>-<branchIndex>-<attempt>`.
- Max 8 concurrent sandboxes per run; orchestrator refuses to exceed.
- Max 150 sandbox starts per UTC day, hard-coded, checked before every create/fork.
- 6s minimum pacing between starts.
- Kill switch: `fk kill <runId>` stops every sandbox labelled `run=<id>`. Must work even if the orchestrator crashes mid-run (labels are the source of truth).
- No secrets in fixtures, logs, diffs, or published data. Redaction pass before any data publish.
- Budget caps: VM spend hard cap $10/day; token ceiling $75 API-equivalent total, abort-and-report at $50. Enforcement: cost oracle reads `/ai-usage` + machine rates after every run; refuses to start a new run over cap.

## 4. Correctness invariants

- **Initial-state equality:** after every fork, exec `git rev-parse HEAD` + file-tree hash + service manifest hash; must match source values or branch is invalidated and recorded as `invalid_fork`.
- **No self-reported success:** only clean-fork verification counts.
- **Test immutability:** any branch patch touching files under `tests/` or `verify*` is auto-rejected (`rejected_test_tampering`).
- **Baseline reproduction:** fixture's failing check must reproduce on a fresh boot before any run counts.
- Hidden tests never exist in the agent's sandbox. They are injected only into verification sandboxes.

## 5. Fixtures (3 pilot tasks)

Each fixture lives in `fixtures/<name>/` and contains:

```
README.md         what the task is, why branches diverge
app/              the repo the agent works in (committed files only)
setup.sh          idempotent, deterministic; builds/out-of-git state (db, caches, services)
prompt.md         the base agent prompt (task statement, no strategy hints)
strategies/*.md   branch-specific continuation prompts (minimal-patch, root-cause, test-first, unguided)
check.sh          decision-point check: exits non-zero while task unsolved (visible to agent ok)
hidden-tests/     injected only at verification time
verify.sh         runs hidden tests, prints verdict JSON to stdout: {"pass":bool,"detail":...}
```

Pilot tasks (divergent-strategy design is the point):

1. **cache-race** — small TS/Node API with a cache that serves stale/inconsistent responses under concurrency. Divergent fixes: mutex/locking vs delete-cache-recompute vs version-stamping. State outside git: running server + pre-populated cache entries created in setup.
2. **perf-invariant** — naive O(n²) data-processing CLI over a deterministic generated dataset; must produce byte-identical output >= 10x faster. Divergent: algorithmic rewrite vs memoization vs parallelism. State: generated dataset + prebuilt artifacts outside git.
3. **dirty-migrate** — service with a half-applied sqlite migration and orphaned upload files on disk; tests fail because data and code disagree. Divergent: fix-forward migration vs rebuild-from-source-of-truth vs selective rollback. State: dirty sqlite db + orphan files, none in git.

Dry-run gate: each task must demonstrate >= 2 genuinely divergent plausible strategies before entering the matrix.

## 6. Experiment matrix (pilot)

```
tasks:        3 fixtures
branchFactor: 1, 2, 4
arms:         diverse (distinct strategy prompts), unguided (identical continuation prompt)
reps:         3 per cell
```

Worst case 3 × (1+2+4) × 2 × 3 = 126 branch-runs. Spread over >= 2 days under start limits. Harness: one primary integrated agent harness (choose at spike time by what is authenticated; default Claude Code).

## 7. Telemetry schema

Per branch-run, one JSON object (`data/runs/<runId>/branches/<n>.json`):

```
runId, task, arm, branchFactor, branchIndex, rep,
sandboxId, conversationId,
timestamps: {created, ready, promptStart, promptEnd, forkMs, verifyMs}
vmSeconds, vmCostUsd (computed from machine type rate)
tokens: {input, output, cacheRead, cacheWrite} from /ai-usage (per-sandbox attribution)
initialHashMatch: bool
patchStat: {files, insertions, deletions}
verdict: pass | fail | rejected_test_tampering | invalid_fork | timeout | harness_error
verifyDetail: string
eventsPath: raw NDJSON event stream for the branch
```

Plus `data/runs/<runId>/manifest.json`: matrix cell, git sha of forkatlas, fixture versions, harness/model, timestamps, operator notes.

## 8. Metrics and analysis

- Primary: time-to-first-verified-green per (task, arm, branchFactor), medians + distributions over reps.
- success@time, success@budget curves.
- VM seconds + dollars per solution. Tokens per solution.
- **Branch failure correlation**: pairwise patch similarity + same-wrong-answer rate within a cell. This is the headline analysis.
- Fork overhead distribution: stop->snapshot->fork->ready latency.
- Failure taxonomy counts.

## 9. Replay UI

Static site in `ui/` (no framework beyond what already exists in repo; plain TS/vite build or even vanilla). Input: `data/runs/**`. Branch tree per run, per-branch status color, cost/token ticker, timeline scrub. Used to capture the demo video. No staging: UI renders only real run data.

## 10. Repo layout

```
SPEC.md README.md package.json tsconfig.json
src/       cli.ts boat.ts orchestrator.ts verify.ts telemetry.ts cost.ts types.ts util.ts
fixtures/  cache-race/ perf-invariant/ dirty-migrate/
analysis/  notebooks or scripts producing the published tables/figures
ui/        static replay UI
data/      raw run data (reviewed + redacted before publishing)
docs/      evidence, spike results, decisions
```

## 11. Open questions resolved at spike

- Does resuming the same conversation id concurrently in 2+ forks actually work? (docs imply yes; untested live)
- Which harness/model is authenticated and what does it cost?
- Exact fork->ready latency distribution on small/default.
- Does `/ai-usage` attribution granularity suffice per sandbox per day (it should: 1 branch = 1 sandbox)?

---

## AMENDMENT 2026-12-13 (post-validation reality constraints)

### Hard constraints now in force
1. **No credential use without explicit user permission.** The Anthropic API key was removed from the Boat credential profile (`connected: []` verified). No harness is currently configured; matrix data collection is blocked until the user explicitly selects a credential path.
2. **No paid Boat plan.** Trial tier only: 2 concurrent sandboxes, 75 starts/day, 5 starts/min.
3. GitHub repo live (private): github.com/nikolas-sapa/forkatlas.

### Matrix redesign for trial tier
- Branch factors reduced to **{1, 2}**. Factor 4 requires 4 concurrent VMs and is impossible on trial; the writeup must state this as a limitation and scope the science to "does parallelism help at all" rather than the full collapse curve.
- Peak concurrency per run: exactly 2 (both branch forks). Verification happens after branch stop, so it never exceeds the cap.
- Starts budget: 75/day ÷ ~5 starts/run (source + 2 forks + 2 verifiers) ≈ 15 runs/day hard ceiling; orchestrator self-caps lower.
- Proposed reduced pilot: 2 tasks × {1,2} × 2 reps × 2 arms = 16 runs ≈ 80 starts ≈ 2 days. Cache-race validated; second task TBD after dry-run (dirty-migrate or perf-invariant).
- All matrix execution waits on the credential decision. Validation runs already completed prove pipeline correctness with claude-code/haiku; whichever harness the user permits becomes the study harness and is recorded as such.

### Credential options (user decision required, no default)
1. Claude subscription OAuth token (claude setup-token) — zero marginal dollar cost, rate-limit bounded
2. ChatGPT subscription sign-in via codex harness — same economics
3. Free-tier OpenRouter models — weakest models, honest-cost zero, validity hit
4. Any other provider key he explicitly offers
5. Collect no matrix data: publish harness + validation evidence only, dataset deferred

### Validation evidence already secured (no further credential needed)
- Fork disk fidelity exact; conversation memory survives fork with independent continuation
- End-to-end divergent run: minimal-patch FAIL vs root-cause PASS, hidden-verifier adjudicated
- Prime-leakage invariant, test-tamper rejection, invalid-fork detection, concurrency cap — all enforced in code and smoke-tested


---

## AMENDMENT 2 - 2026-12-13: Devin-driven branches, zero credentials

### Decision
User directive: no API keys at all. The experiment driver is Devin itself (the operator's existing session plus subagents), not a Boat integrated harness. No OpenRouter, no Anthropic, no codex — nothing billable.

### Architecture change
- Prime phase: driver execs into the source sandbox (investigate, diagnose, run check). Diagnosis captured as text artifact.
- Checkpoint + fork unchanged (Boat primitives — the thing being measured).
- Each branch: an independent Devin subagent receives ONLY (a) the shared diagnosis text, (b) its strategy prompt, (c) boat exec access to its own fork. Subagents have disjoint context — no cross-branch contamination, which is exactly the experimental isolation forked conversations provide.
- Verification unchanged: hidden tests in clean forks, no self-reporting.

### What this preserves
- The core research question: counterfactual branching economics on real machine state — fork fidelity, divergence, failure correlation, time/cost per verified solution.
- Machine-state fork fidelity as the measured Boat primitive (the actual novelty wedge).
- Branch independence (subagent isolation is stricter than conversation forking).

### What it costs (honest limitations for the writeup)
1. **No per-branch token metrics.** Devin subagents don't expose per-branch token counts. Token-cost-per-solution is dropped as a metric; VM cost + wall time + outcome remain. The validated token-attribution machinery (session-log scraping) stays in the repo as built-but-unused capability, documented.
2. **Harness-generality lost.** Results describe one strong agent driving via exec, not Boat's integrated harnesses. Writeup must not claim cross-harness generality.
3. The Boat-native conversation-forking mechanism is already proven by the spike evidence (MAGENTA-OTTER-7 test) and is presented as a validated platform capability, separate from the matrix mechanism.
4. Throughput bounded by operator session; matrix spread over days, which the trial starts budget (75/day) already requires.

### Unchanged validated assets
pipeline, fixtures, verifier, leakage invariant, fork hashing, UI, both real runs, spike evidence.
