# forkatlas — running findings log

Chronological, evidence-linked. Numbers are per-run; final analysis at matrix completion.
Stratification: promptVersion v1-blind (branches unaware of hidden bar) vs v2-hint (aware it exists).

## Cell log

### cache-race × diverse × factor2 × r1 (fk-devin-mxmw28i2, v1-blind)
- Both branches pass visible check; both FAIL hidden verification.
- Failure mode identical: cache-ordering fixed, store-write atomicity missed. Server crashes on torn JSON read under concurrent write+read.
- **Correlated shallow failure**: divergent strategies (minimal-patch vs root-cause) converged on the same insufficient fix depth.

### dirty-migrate × diverse × factor2 × r1 (fk-devin-mxmy920q, v1-blind)
- Branch 1 (minimal-patch): PASS — full hidden suite (canonical API, export+sqlite checksums, orphan preservation, restart idempotence). 150 insertions, db.js only.
- Branch 2: invalid_infrastructure — sandbox stopped mid-work, zero patch. Not a strategy measurement.

### dirty-migrate × diverse × factor2 × r2 (fk-devin-mxn0409w, v2-hint)
- ALL-PASS. Both branches independently chose idempotent startup-repair confined to db.js (390 vs 311 insertions).
- **Convergent success**: parallel universes produced the same approach with no coordination.

## Emerging hypothesis (to test against remaining cells)

**For a fixed agent and shared diagnosis, counterfactual branches are strongly correlated in both success and failure.** Forking buys redundancy against stochastic failure (flaky test luck, exploration dead-ends), not cognitive diversity. Practical implication: teams wanting diversity must inject it deliberately — different models, different context windows, genuinely different information — not merely fork.

### Confounds being tracked
1. Shared diagnosis primes the solution space by design. The measurement is post-diagnosis divergence (implementation-decision layer), not full-task divergence. Framing must be exact about this.
2. promptVersion stratification: v2-hint compresses the visible/hidden gap. v1 and v2 cells are not naively comparable.
3. Single agent class (Devin subagents). Cross-agent generality untested.
4. cache-race baseline is probabilistic (race fixture occasionally passes unmodified) — baseline gate handles it but failure modes may also be probabilistic; pass/fail variance includes fixture noise.

## Open scientific questions the remaining cells can answer
- Does the unguided arm (identical prompts both branches) converge or diverge? Prediction if hypothesis holds: convergent approach, divergent stochastic outcomes.
- Does test-first strategy produce deeper fixes than minimal-patch/root-cause? (test-first cells queued)
- Factor-1 vs factor-2 success rates at equal attempt counts.

## Operational constraint discovered (2026-12-14)

Trial 75-starts/24h rolling cap exhausted by mid-day. Breakdown: ~25 starts on valid matrix cells, remainder burned by driver debugging, retry storms, and probes. Lesson: every probe has a budget cost; the starts-ledger discipline matters. Matrix completion realistically spans 2-3 days at ~6-7 starts per cell (1 create + 2 forks + 2 verify forks + resumes). cache-race unguided r1 verification is queued pending start replenishment; branch patches are captured and snapshots preserved, so the measurement is delayed not lost.

## Unguided arm preliminary observation (pre-verification)

Both unguided branches — identical prompts, identical everything — independently produced deep fixes including atomic-write handling (temp-file + rename / atomic JSON writes). If verification confirms, this STRENGTHENS the convergence hypothesis: even without strategic guidance or awareness of the specific hidden failure mode, the same agent class converges on the same solution depth. Pending verification before counting.

## Behavioral-path analysis (2026-12-14, command-history mining, preliminary)

Boat retains 7-day command history per sandbox, readable while stopped, zero cost. Backfilled for all devin cells (19-37 commands/branch after pagination fix — default page size is 20, wrapper now paginates to completion).

Command-sequence signatures across branches within each run:
- behavior-profile jaccard (command-type distributions): **0.75-0.86** — branches work with nearly identical behavioral rhythms (write-file / run-check iteration loops dominate)
- files-read overlap: **0.00-0.29** — branches explored *different* files/paths despite convergent outcomes

Caveats: regex-based classification is rough; agents primarily write via base64 heredocs so read-signals are undercounted; operator setup commands approximate-trimmed (first 6). Do not over-interpret — treat as directional.

Directional reading: same working style, divergent exploration paths, convergent solutions. The convergence is not in the process details but in the outcome — which strengthens the "shared priors" interpretation: what branches share is the *model's judgment of what the right fix looks like*, not the search path.

Effort data (wall-clock spans from command timestamps):
- cache-race diverse: 22.9 / 106.1 min (branch2 span inflated — includes the externally-stopped truncation window; treat as invalid)
- dirty-migrate r2: 22.2 / 23.3 min — tight convergence in effort too
- cache-race unguided: 27.0 / 46.5 min — larger spread, consistent with identical-prompt branches still differing in thoroughness

All branches: zero failed commands recorded — status/exitCode semantics need verification before using failure-rate as a signal (possible instrumentation artifact).

## Unguided cell partial verification (2026-12-14, 10:12 UTC)

cache-race unguided r1: **branch 1 PASS** — hidden verification detail: "64 interleaved reads and 4 writes consistent; correctness table satisfied". The unguided branch's deep fix (mutex serialization + atomic writes) genuinely survives the hidden concurrency stress that killed both diverse-strategy branches in cell 1. Branch 2 hit harness_error — verification fork creation starved by the daily-start cap mid-run (only 2-3 slots had trickled free). Branch 2 verdict pending re-verification.

Emerging pattern across cells:
- diverse r1: convergent SHALLOW failure (both same insufficient fix)
- dm diverse r2: convergent success (both same startup-repair)
- unguided r1: branch 1 deep success; branch 2 pending — if pass, convergent-depth success again

Within-cell convergence holds across every measured cell so far, regardless of whether the convergence point is shallow-insufficient or deep-sufficient. The outcome variance is BETWEEN cells (which depth the convergence lands at), not within them.

## Unguided cell complete: the depth-inversion paradox (2026-12-14, 10:23 UTC)

cache-race unguided r1 now fully verified: **BOTH branches PASS** — identical hidden-test details ("64 interleaved reads and 4 writes consistent; correctness table satisfied"). Verified autonomously by the trickle watcher as rolling slots freed.

The cross-cell pattern on the SAME task (cache-race), both arms blind to hidden tests (v1):
- **diverse r1: ALL-FAIL, convergent shallow** — even the root-cause-instructed branch converged to the same insufficient fix as minimal-patch
- **unguided r1: ALL-PASS, convergent deep** — both free-choice branches independently chose mutex serialization + atomic writes

Depth inversion: the arm WITH strategic diversity guidance produced the shallow convergence point; the arm WITHOUT any guidance produced the deep one. Hypothesis (n=1 per cell, needs the r2 reps): the minimal-patch instruction anchored the diverse cell's shared priming shallow, and convergence amplified it. Free-choice agents default to their training prior, which for this failure class is a thorough fix. Strategy guidance may move the convergence point DOWN in quality as easily as up.

Caveats: single reps, same agent class throughout, fixtures synthetic. The r2 reps and dm-unguided cell directly test replicability.

## Quantitative convergence measurement — unguided pair (2026-12-14) — unguided pair (2026-12-14)

Patch-text analysis of the two unguided branches (identical prompts, zero strategy guidance):

- **File-level convergence: shared core, one structural divergence.** Both branches modified the same three files (`cache.js`, `server.js`, `store.js`); branch 1 additionally extracted the mutex into `mutex.js`. File-Jaccard 0.75.
- **Added-token Jaccard: 0.75** — identical implementation vocabulary: same mutex/atomic-write symbols and mechanism names. **Added-line Jaccard: 0.35** — literal lines differ. The signature of semantic convergence: same approach, same mechanisms, independently written code.

Reading: the convergence is **semantic/architectural, not textual**. The branches cannot see each other — yet independently chose the same files, the same two mechanisms (write-serialization + atomic persistence), and partially overlapping implementation lines. This is the sharpest evidence yet for the shared-priors model: what forking copies is the model's judgment of what the fix should look like. Diversity of surface implementation exists (65% of lines differ); diversity of approach does not (shared core files, same mechanism pair).

Methodology note: patch-text comparison is now the quantitative convergence metric for all future cells — file-overlap ratio + added-line Jaccard, reported together since neither alone captures approach-level similarity.

## Mechanistic hypothesis: instructions narrow, priors wander (2026-12-14)

Key detail: the shared diagnosis prescribes serialization but says NOTHING about atomic persistence — the hidden failure mode (torn store.json writes) is undiagnosed. Yet both unguided branches fixed atomic writes anyway, while neither diverse branch did.

Reading: explicit strategy instructions (even "root-cause") frame the diagnosis as the complete problem statement — they narrow the search to the diagnosed issue. The unguided prompt ("continue working on the task") leaves problem-framing itself to the agent's prior, which includes general robustness practices (atomic persistence is a standard journeyman pattern). The branches that were told less discovered more.

Testable prediction: an unguided branch on a task whose hidden failure mode is OUTSIDE common training priors should fail the same way diverse branches do — the advantage is prior-coverage, not magic. Fixture design for future cells can exploit this.

## Smoking gun: the shallow patch is the diagnosis, verbatim (2026-12-14)

Patch recovery (mw28i2 branch 1, diverse/minimal-patch FAIL) shows the fix is a literal implementation of the diagnosis prescription: the diagnosis said "single-write ordering or version-checked fill" and the patch implements exactly `canUseSnapshot` version-checked fills — and nothing else. No mutex serialization of store writes, no atomic persistence. The agent implemented the diagnosis, not the fix.

This is the mechanism made visible: the bounded prompt (diagnosis + strategy) became the boundary of the search space. The unguided branches — same diagnosis, no strategy frame — went beyond it to atomic writes the diagnosis never mentioned. Evidence quality: direct patch-text comparison, not inference.

Size signal as a depth proxy: shallow diverse patch ~3.4k chars; deep unguided patches ~11k chars. Patch size correlates with verification outcome across these cells — worth testing as a cheap predictor in the full matrix.

Operational note: resume counts against the starts budget (empirically confirmed — one resume dropped remaining from 1 to 0). Patch recovery is NOT free; budget it like verification.

## REPLICATION CONFIRMED: convergent depth is not n=1 (2026-12-14, 13:55 UTC)

cache-race unguided r2 (fk-devin-mxn6234t): **BOTH branches PASS hidden verification** — identical verdict detail to r1. Byte-identical priming (verbatim diagnosis copy), fresh independent branches, same result.

Cross-rep convergence comparison:

| metric | r1 pair | r2 pair | reading |
|---|---|---|---|
| file-jaccard | 0.75 | 0.67 | same repair sites across reps |
| token-jaccard | 0.75 | 0.36 | vocabulary overlap varies |
| line-jaccard | 0.35 | **0.08** | near-zero textual overlap in r2 |
| **MSJ (mechanisms)** | 0.50 | **0.75** | mechanism selection strongly shared |

r2 is the cleanest possible demonstration of the methodology's semantic-convergence signature: MSJ 0.75 (shared: version-guard, cache-invalidation, cache-write-through; b2 adds atomic-persistence) against line-jaccard 0.08. **The branches write completely different code that implements the same repair.** This is not copying, not template recall, not coincidence — it is convergence at the mechanism-selection level, which is exactly what "shared priors" predicts.

Cumulative evidence base for the launch claim: 4 independent unguided branches across 2 cells, all converging on the same mechanism family, all verified in clean forks. The diverse-arm shallow convergence (cell 1) plus the mechanistic hypothesis (instructions narrow the search) now stand on replicated ground.

Next discriminating cells per related-work analysis: E1 within-checkpoint strategy contrast (removes the cross-run confound in the depth-inversion comparison), E2 diagnosis-prescriptiveness ablation (tests whether the diagnosis is the convergence engine).

## Cross-cell behavioral convergence (2026-12-14, 14:05 UTC)

Command-bigram Jaccard across all four verified unguided branches:

| pair | jaccard | relation |
|---|---|---|
| r2b1 x r2b2 | 0.61 | within-cell r2 |
| r1b1 x r1b2 | 0.43 | within-cell r1 |
| cross-cell mean | ~0.34 | independent checkpoints |

Honest reading: within-cell behavioral overlap exceeds cross-cell, but cross-cell overlap is far from zero. Command sequences partly reflect generic task-driven exploration (read files, run node, run check) — every competent agent produces similar bigrams regardless of approach. Behavioral-profile overlap is therefore a WEAK convergence signal compared to mechanism selection (MSJ), which isolates the repair decision itself. Reported for completeness; the mechanism-level evidence carries the claim. Notably r2's within-cell behavioral overlap (0.61) exceeds r1's (0.43) even though r2's patch-text overlap is far LOWER — behavior converges more than implementation, consistent with the semantic-not-textual thesis.

## E1 within-checkpoint control + the mechanism matrix (2026-12-14, 14:30 UTC) — the decisive table

E1 result: minimal-patch PASS, unguided FAIL (`{"error":"Unexpected end of JSON input"}` — the torn-write mode). Inverse of the original inversion. But the patch analysis reveals the pass/fail is not the real story. Mechanism matrix across all cache-race branches:

| branch | verdict | write-serial | version-guard | atomic-persist | invalidation | write-through | err-tolerant |
|---|---|---|---|---|---|---|---|
| diverse-minimal (cell 1) | FAIL | · | ✓ | · | · | · | · |
| unguided r1b1 | PASS | ✓ | ✓ | ✓ | · | · | ✓ |
| unguided r1b2 | PASS | · | ✓ | ✓ | · | ✓ | ✓ |
| unguided r2b1 | PASS | · | ✓ | · | ✓ | ✓ | · |
| unguided r2b2 | PASS | · | ✓ | ✓ | ✓ | ✓ | · |
| minimal E1b1 | PASS | · | ✓ | · | · | · | · |
| unguided E1b2 | FAIL | · | ✓ | · | ✓ | · | · |

Three findings, in ascending importance:

**1. The hidden verification verdict is controlled by exactly one mechanism: atomic-persistence.** Branches implementing it: 3/3 PASS. Branches without it: mixed (2 PASS, 2 FAIL) — pass/fail is stochastic on the undiagnosed torn-write mode. E1b1 (minimal) passed with the IDENTICAL mechanism profile that failed in cell 1 — same mechanisms, different luck. Single-run hidden verification is noise-dominated for stochastic failure modes; the harness needs repetition (3-5 stress runs, report rate). Methodology upgrade queued.

**2. Version-guard is universal: 7/7 branches implement it.** It is also the mechanism the diagnosis prescribes verbatim. Whether universal because prescribed or because obvious is exactly what E2 (prescriptiveness ablation) discriminates — the symptom-only diagnosis artifact is already staged in fixtures/cache-race/diagnosis-symptom-only.txt.

**3. The depth inversion is real but noisier than first measured, and E1 complicates it honestly.** Atomic-persistence discovery rate: unguided 3/5, guided/minimal 0/2. Direction consistent with the inversion but n is small. Within-checkpoint E1: unguided did NOT discover atomic persistence either — the unguided depth advantage did not replicate in this instance. The strongest surviving claim is not "unguided goes deeper" but: **convergence on the prescription is near-total regardless of strategy text (version-guard 7/7), while the undiagnosed failure mode is discovered only intermittently and unpredictably (3/7) — and that discovery, not the instructions, is what determines survival.** Correlated failure is therefore mechanistically located: branches correlate because they inherit the same diagnosis-bounded search space, and they fail together whenever the true fix lives outside it.

This is a better launch story than the original inversion: it is mechanistic, replicated across 7 branches, honest about noise, and it makes the diagnosis-as-convergence-engine experiment (E2) the obvious next move.

---

## E2 diagnosis-prescriptiveness ablation (fk-devin-mxobvfm0) — 2026-12-15

**Design.** Same checkpoint, same fixture, both branches unguided. Sole manipulation: Branch 1 received the full mechanism-prescribing diagnosis verbatim (same as all prior cells); Branch 2 received a symptom-only description — observable behavior, constraints, zero mechanism, zero prescription. Hidden verification: fixed 3-rep protocol (see harness note), both branches 3/3 PASS.

**Results.**

| | B1 full-prescription | B2 symptom-only |
|---|---|---|
| hidden verdict | PASS 3/3 | PASS 3/3 |
| files touched | cache.js, server.js | cache.js, server.js, **store.js** |
| version-guard | YES | YES — **without any prescription** |
| write-serialization | YES (promise-chain queue) | YES (per-item chaining) |
| cache-write-through | YES | YES |
| atomic-persistence | NO | **YES — tmp-file + rename, the undiagnosed failure mode** |
| root-cause analysis depth | both diagnosed failure modes | both modes PLUS unsynchronized store writes — deeper than the diagnosis itself |

Audited MSJ across the ablation: **0.75** (detector output 0.25 with two audited false negatives — see AUDIT.md).

**Reading per pre-registered protocol:** the symptom-only branch implemented version-guard anyway → **convergence on the prescribed mechanism is prior-driven, not diagnosis-driven.** The branches converge because the models carry the fix family as a trained prior, not because the diagnosis prescribes it.

**Unanticipated directional finding (n=1 per arm, hypothesis-grade):** the prescription may CAP depth. B1 fixed exactly the diagnosed scope and stopped. B2, forced into first-principles analysis, exceeded the diagnosis — finding and fixing the undiagnosed store-layer failure mode that only 3/7 prescription-carrying branches ever found. The diagnosis-bounded search space story inverts: the diagnosis doesn't just fail to help depth, it may actively bound it.

**Harness note.** The 3-rep verify protocol's first execution revealed it never reset state between reps while expecting version:2 post-write — mathematically impossible for any correct branch in reps 2-3. Round-1 verdicts (both FAIL) were harness artifacts, invalidated with cause documented in driver-state; fixed by reseeding per rep; re-verification produced the verdicts above. Also fixed: baseline-reproduction gate upgraded from single-shot to up-to-4 attempts (the stochastic race probe can pass once by luck); fixture upload exclusion for diagnosis variant files (contamination caught pre-spawn and cleaned from both branches).

**Launch narrative consequence.** "The search space is bounded by the diagnosis" does NOT survive E2 in its simple form. What survives: (1) parallel branches converge on the same mechanisms regardless of instructions AND regardless of diagnosis content — convergence is real, robust, and prior-driven; (2) depth varies independently and neither prescriptions nor strategy text control it; (3) green outcomes continue to not track mechanistic correctness (both E2 branches self-reported deep correct fixes before any hidden verification — here they happened to be right, which is the exception that sharpens the rule). The honest reframe: you cannot steer parallel agents through prompt text — they build what their priors carry, and the only thing that reliably varies is whether they stumble into the failure modes nobody told them about.
