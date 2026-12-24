# forkatlas

[![CI](https://github.com/nikolas-sapa/forkatlas/actions/workflows/ci.yml/badge.svg)](https://github.com/nikolas-sapa/forkatlas/actions/workflows/ci.yml)

**When does forking machine state beat thinking longer?** forkatlas captures the file-tree state of a stopped coding-agent VM at a decision point, copies it into parallel branches on [Boat](https://boat.dev), seeds fresh independent agent sessions with the same diagnosis and divergent fix strategies, independently verifies the outcomes, and publishes the measurement: time, cost, and — the interesting part — how often parallel branches make the *same* mistake anyway.

## What this is

- **A harness** (`scripts/`, `src/`) that drives the full loop: prepare a broken-project fixture on a Boat VM, stop and checkpoint it, fork N file-tree-hash-matched copies, independent agent sessions implement divergent strategies, hidden-test verification in clean forks, per-branch manifests.
- **A study** (`data/runs/`, published at release): branch factors {1, 2} with strategies {minimal-patch, root-cause, test-first, unguided} across task fixtures, measuring verified-pass rates, wall time, VM cost, and branch failure correlation.

## Why machine state is the point

The fixtures are built so state lives *outside git*: pre-seeded databases, cache state, migration half-completed. Conversation-level fork tools can't carry that. Stopped-VM forking can carry the disk state, and we verified the limited fidelity claim we rely on: SHA-256 of the file tree matches across forks (see `docs/spike-result.md`). We do **not** claim identical live RAM, process state, open sockets, entropy, clock, or external-service state. Separately, we verified that Boat's integrated-harness conversation memory can survive forking in the MAGENTA-OTTER-7 spike; that spike validates a capability, but it is not how the matrix branches were driven.

## Hard-won invariants (the interesting engineering)

- **Prime-leakage detection**: if the check passes before forking, the run is theater — invalidated automatically.
- **Fork state equality**: every branch's git HEAD + file-tree hash + service-manifest hash must match the checkpoint or the branch verdict is `invalid_fork`.
- **Test-tamper rejection**: patches touching test/verification paths are rejected before verification.
- **Hidden verification**: agents iterate against a visible check; verdicts come from a stricter hidden suite running in a separate clean fork. No self-reported success counts.
- **Correlated failure is a first-class measurement**: branches converging on the same insufficient fix is a result, not noise.

## Emerging results (matrix in progress, updated as cells land)

Within-cell convergence is the dominant pattern so far — branches sharing the same file-tree state and diagnosis converge on the same fix shape whether that shape is sufficient or not:

| cell | outcome | reading |
|---|---|---|
| cache-race · diverse · r1 | ALL-FAIL | convergent **shallow** failure: both branches independently wrote the same insufficient fix (passed visible check, failed hidden concurrency stress) |
| dirty-migrate · diverse · r2 | ALL-PASS | convergent success: both independently wrote the same startup-repair approach in db.js only |
| cache-race · unguided · r1 | ALL-PASS | **depth inversion**: identical prompts, no guidance — both branches independently chose deep fixes (mutex + atomic writes) and survived hidden stress. The guided-diverse cell on the same task converged shallow and failed entirely |
| cache-race · unguided · r2 | ALL-PASS | **replication confirmed**: verbatim priming, fresh branches — same deep convergence. MSJ mechanism-overlap 0.75 against line-overlap 0.08: completely different code implementing the same repair |
| cache-race · E1 within-checkpoint | minimal PASS / unguided FAIL | pass/fail inverted — but mechanism analysis shows the verdict tracks exactly one thing: whether the branch discovered the *undiagnosed* torn-write mode (atomic-persistence 3/3 PASS across all cells; without it, coin flips). The load-bearing result: version-guard — the mechanism the diagnosis prescribes verbatim — is in **7/7 branches across every arm**. Convergence is diagnosis-bounded, instruction-independent |
| dirty-migrate · diverse · r1 | 1 PASS valid, 1 invalid | invalidation infrastructure-proven (sandbox externally stopped mid-work) |

The outcome variance is **between cells** (which depth the convergence lands at), not within them. Preliminary hypothesis: in this post-diagnosis, same-agent, small-n regime, forking buys redundancy against stochastic failure more reliably than diversity of approach. Full stratified analysis publishes with the dataset.

## Honest limitations

- Branch drivers in the zero-credential matrix are fresh Devin subagent sessions (SWE-class) driving sandboxes via `boat exec`. They are operationally independent, but they are not a continuously forked integrated agent mind: they inherit identical machine file state plus a shared written diagnosis, not the original agent's live memory.
- The results describe this one strong external-driver agent, not Boat's integrated harnesses. The harness-fork memory capability is validated separately (spike evidence) but is not the matrix mechanism.
- No per-branch token metrics in the zero-credential configuration; VM cost + wall time + verified outcomes are the quantitative axes.
- Trial-tier concurrency (2 sandboxes) caps branch factor at 2. The N=4 collapse curve is out of scope for this edition.
- Small task sample; fixtures are synthetic though designed against real failure modes. Results don't generalize to all agent work.

## Reproduce

Requires a Boat account (`boat login`). No LLM API keys needed for the zero-credential driver — the operator session plus subagents supply the intelligence.

```sh
npm install && npx tsc
npm test               # build + mocked end-to-end smoke (verifier, tamper rejection, teardown) — no Boat account needed
node scripts/devin-run.mjs prepare --task cache-race
# operator diagnoses (see RUNBOOK.md), then:
node scripts/devin-run.mjs fork --run data/runs/<runId> --factor 2
# branch subagents implement strategies, then:
node scripts/devin-run.mjs verify --run data/runs/<runId>
node scripts/export-ui-index.mjs && ui/serve.sh   # replay at localhost:8000/ui/
```

`RUNBOOK.md` has the full matrix procedure. `SPEC.md` has the architecture and amendment history. `docs/spike-result.md` has the fork-fidelity evidence.

## License

MIT (fixture apps and harness). Measurements are published as data, not claims of generality.
