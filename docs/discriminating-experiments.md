# forkatlas discriminating experiments

Date: 2026-12-14. Planning horizon: next 3 days, existing zero-credential harness, fixtures `cache-race` and `dirty-migrate`, branch factor ≤2, fresh Devin-subagent branches.

## What must be differentiated

The four closest prior works leave a specific measurement gap:

- **ParallelEnv** measures resolve rate and cost of Docker-container tree forking on SWE-bench Pro. It does not report patch-level semantic convergence, same-wrong-answer rates, or the causal effect of shared diagnosis/priming.
- **Graviet & Shah** compare full-sandbox snapshot branching with independent retry and show that the value boundary is state outside the repository. They do not compare final-patch mechanisms or correlated failures, and they do not hold a written diagnosis constant while ablating machine-state inheritance.
- **StateFork/Waypoint** measures restoration fidelity/efficiency and task completion for terminal-agent search. It does not ask whether branches produce independent hypotheses or merely correlated implementations.
- **SWE-Replay** measures cost/resolve rate and repository-file exploration diversity. It does not measure final-patch semantic convergence, co-failure, or divergent-strategy injection from identical machine state.

forkatlas's discriminating contribution is therefore not another solve-rate curve. It is a causal measurement of **when shared state/priming produces shared solutions and shared failures**, under clean-fork hidden verification.

## Measurement prerequisites before these cells count

1. Implement the metric vector in `docs/convergence-methodology.md` at least at the mechanism-label level. Without it, “convergence” remains a manual reading.
2. Persist both branch patches in every run. A pairwise convergence cell with one missing patch is a verdict cell, not a convergence measurement.
3. Record exact branch prompt variant in `driver-state.json` and manifest. Do not infer arm assignments after the fact.
4. Pre-register the cell type before reading patches. Small-n results are still useful as controlled existence/counterexample evidence, but not as stable rates.
5. Keep the 15-minute per-branch wall cap constant within a comparison. Otherwise depth differences may be budget artifacts.

## Recommended experiment set

### E1 — Within-checkpoint strategy contrast: does the depth inversion survive causal control?

**Priority:** highest. **Fixture:** `cache-race` first, `dirty-migrate` second if budget allows. **Cost:** same as one normal factor-2 cell, about 7 sandbox starts plus slack.

**Cell spec:**

- Prepare and diagnose exactly as current runbook.
- Fork factor 2 from the same stopped checkpoint.
- Both branches receive the same full diagnosis verbatim.
- Branch A receives `minimal-patch.md`.
- Branch B receives `unguided.md`.
- Randomize or alternate which sandbox index gets which prompt.
- Everything else unchanged: fresh subagent, only `boat exec`, same wall cap, hidden verification in clean forks.

**Why this cell matters:** the current inversion compares across separate runs and different pair compositions. The diverse cell paired minimal-patch with root-cause; the unguided cell paired unguided with unguided. Fixture stochasticity, checkpoint variation, operator diagnosis drift, and run-to-run model stochasticity are confounds. Putting minimal and unguided on the same checkpoint turns the depth inversion into a controlled within-run contrast.

**Relation to prior work:** ParallelEnv, SWE-Replay, and StateFork vary search/exploration policy but do not publish semantic convergence under controlled instruction injection. This isolates the causal effect of strategy framing rather than measuring only solve rate.

**Measurements:**

- hidden verdict per branch;
- mechanism sets and MSJ;
- behavioral signatures/BCS once probes exist;
- patch size, files/hunks, ASTDJ, surface EditSim;
- branch work time and visible-check iteration count.

**Publishable outcomes either direction:**

- If minimal converges shallow/fails while unguided goes deep/passes on the same checkpoint, the anchoring interpretation becomes much stronger: strategy text moved the convergence point.
- If both converge on the same depth, the original cross-cell inversion was probably a small-n/cell-noise artifact. That is also publishable because it prevents overclaiming and reframes convergence as robust to instructions.

### E2 — Diagnosis-prescriptiveness ablation: is the shared diagnosis the convergence engine?

**Priority:** highest. **Fixture:** `cache-race`. **Cost:** one normal factor-2 cell per rep.

**Cell spec:**

Use the same checkpoint and unguided continuation style for both branches. Vary only the diagnosis artifact:

- Branch A: current full diagnosis, including mechanism prescription. For cache-race this currently ends: “Fix must serialize cache updates with store writes (single-write ordering or version-checked fill)…”.
- Branch B: symptom-only diagnosis. Example:

```text
Diagnosis (cache-race): after a successful write response, some concurrent or subsequent reads can return an older item version or a response whose fields do not belong to the same version. The visible check reproduces the failure. The cache must remain part of the service and the HTTP API shape must remain unchanged.
```

Branch B receives no root-cause location and no prescribed fix mechanism. Both receive `unguided.md`. Randomize assignment. If a second rep is possible, swap branch index.

**Why this is the right diagnosis ablation:** “diagnosis quality” is too vague. The causal variable suggested by the smoking-gun patch is **prescriptiveness/information bandwidth**: whether the artifact names the root cause and tells the agent the shape of the fix. That is what could bound the search space. A generic “good vs bad diagnosis” arm would mix correctness, specificity, location, and mechanism prescription.

**Optional later variant, not first priority:** correct-prescription vs plausible-wrong-prescription. That measures inherited misinformation and is interesting, but it risks measuring prompt gullibility rather than the current launch mechanism.

**Relation to prior work:** none of ParallelEnv, Graviet, StateFork, or SWE-Replay holds machine state constant while manipulating the inherited textual diagnosis. This is squarely forkatlas's niche: shared priming as a causal producer of correlated solutions.

**Measurements:** same as E1, plus a manual or detector-based flag for `diagnosis-verbatim-implementation` — whether the patch implements only the prescribed mechanism and stops there.

**Publishable outcomes either direction:**

- If full-prescription branches implement the prescription shallowly while symptom-only branches explore deeper, shared priming is causally implicated in correlated shallow failure.
- If both branches converge anyway, convergence is driven more by model priors/task/machine state than by the diagnosis wording. That weakens the current narrative but strengthens the broader correlated-priors result.

### E3 — Budget-matched solo control: is breadth beating thinking longer, or merely spending wall-clock differently?

**Priority:** high. **Fixture:** `cache-race`. **Cost:** lower than a factor-2 cell, roughly 4 starts plus slack, but longer wall time.

**Cell spec:**

- Prepare, diagnose, checkpoint, and fork once.
- One fresh unguided branch receives the same diagnosis and unguided prompt.
- Give it approximately the same total agent wall-clock budget as two parallel branches combined. If branches are capped at 15 minutes each, the solo control cap is 30 minutes.
- Verify in a clean fork exactly as normal.
- Run one rep on cache-race; if budget allows, one on dirty-migrate.

**Why this control:** the launch hook asks “when does forking machine state beat thinking longer?” The current matrix cannot answer it because there is no budget-matched single-agent arm. A one-attempt solo control with the same 15-minute cap measures only redundancy, not the parallel-vs-serial compute tradeoff.

The queued `factor1` cells are directionally right but currently underspecified. They should become **budget-matched solo** cells. They should not be called sequential-retry controls unless they actually include retry/adaptation.

**Relation to prior work:** Graviet compared snapshot branching with independent retry under a token budget and found retry often stronger; ParallelEnv compares parallel/serial scaling at matched LLM dollar cost. forkatlas cannot match tokens in the zero-credential driver, so wall-clock and visible-check-iteration counts are the available proxies. That limitation must be explicit. The unique addition is measuring not just pass rate but whether parallel branches collapse onto the same solution mechanism.

**Publishable outcomes either direction:**

- If the pair passes while the 30-minute solo fails or goes shallow, redundancy/parallel search has measurable value in this regime.
- If the solo goes deeper or passes while branches duplicate shallow work, the “forking buys correlated redundancy, not depth” thesis gains its missing control.
- If both converge on the same mechanism, parallelism is shown to add little cognitive diversity even when it adds wall-clock coverage.

### E4 — State-artifact inheritance ablation: does machine state add information beyond the written diagnosis?

**Priority:** high for substrate positioning; slightly lower for behavioral launch claims. **Fixture:** `dirty-migrate` because its state is genuinely outside git. **Cost:** one modified factor-2 comparison plus control setup; feasible in 3 days if scoped tightly.

**Cell spec:**

Create an ecologically valid post-diagnosis investigation artifact in the source sandbox after the normal read-only diagnosis, for example:

- `analysis/schema-dump.txt` — SQLite schema and migration table output;
- `analysis/file-consistency.txt` — hashes/paths of missing/orphaned uploads;
- `analysis/api-observations.json` — observed failing API responses.

Then compare two fresh unguided agents with the same written diagnosis and wall budget:

- **Inherited-state arm:** fork the checkpoint containing those analysis artifacts and dirty `.state`.
- **No-artifact control:** a freshly prepared fixture sandbox with equivalent dirty setup but without the analysis artifacts. The agent receives the same written diagnosis text.

This is not a perfect same-checkpoint comparison, because the environments intentionally differ. That is the point: the independent variable is whether machine-resident investigation state survives. Persist hashes of the artifacts and dirty state in both arms.

**Important fixture-validity note:** current fixture setup is deterministic, so a fresh setup may reconstruct much of the same dirty state. Therefore do **not** claim this tests “fork vs fresh setup” unless the artifact and/or runtime mutation is actually absent in the control. The measurement is specifically inheritance of post-diagnosis investigation residue, not the base fixture state. If time permits, add a git-only control that deletes `.state`, but that is a bigger fixture-engineering job and is not required for the first discriminating measurement.

**Relation to prior work:** Graviet showed full snapshots matter when progress lives outside the repository; SWE-Replay treats non-repo state as an expensive exception and replays actions. Neither holds the written diagnosis constant and asks whether machine-resident diagnostic residue changes patch depth or failure correlation. This is the exact Boat-relevant boundary condition.

**Publishable outcomes either direction:**

- If inherited-state agents repair faster/deeper or avoid a characteristic failure, forkatlas produces direct evidence for disk-state inheritance in dirty-runtime coding work.
- If no-artifact agents perform equivalently, most value was in the textual diagnosis, not the machine residue. That is a blunt but valuable negative result for snapshot branching and prevents substrate overclaiming.

### E5 — Information-asymmetry diversity injection: can real semantic diversity break convergence?

**Priority:** optional fifth cell, after E1/E2. **Fixture:** `cache-race`. **Cost:** one normal factor-2 cell.

**Cell spec:**

Same checkpoint, same full diagnosis, same unguided base prompt. Add one extra hypothesis to only one branch:

```text
Additional hypothesis to evaluate: the persistence layer may be vulnerable to non-atomic JSON writes or torn state. Consider durability as well as cache coherence, while keeping the public API unchanged.
```

The other branch receives a neutral filler sentence of similar length. Randomize branch assignment.

**Why this cell:** the launch prescription is “if you want diversity, inject it.” That prescription is currently untested. Strategy labels such as root-cause/test-first are process instructions, not necessarily diverse solution hypotheses. This cell tests whether asymmetric semantic information actually decorrelates mechanisms and outcomes.

**Guardrail:** the injected hypothesis must be disclosed as experimenter-provided information, not treated as independently discovered agent competence. It should not mention hidden tests, exact probe counts, or expected verifier strings.

**Relation to prior work:** best-of-N and tree-search systems measure whether more candidates help; they do not measure whether targeted information asymmetry changes same-wrong-answer correlation in branches from the same state.

**Publishable outcomes either direction:**

- If the informed branch adds atomic persistence and passes while the neutral branch converges shallow/fails, deliberate information diversity is a practical decorrelation lever.
- If both still write the same mechanism or fail the same way, shared model priors and machine state dominate even explicit semantic hints, strengthening the correlated-failure warning.

## What not to prioritize

### The planned “sequential-retry control” is not the right primary control as currently described

The runbook says factor 1 is “use single fork with sequential retries,” while the queue calls factor-1 a “single-branch control.” Those are different experiments:

- **Single solo attempt** measures whether having a second independent branch adds coverage.
- **Budget-matched solo continuation** measures whether parallel breadth beats thinking longer.
- **Sequential retry after hidden failure** measures adaptive recovery with verifier feedback.
- **Independent retry from scratch** measures the Graviet-style baseline, but in the current forkatlas matrix it is almost the same treatment as a forked branch because matrix branches are already fresh agent sessions seeded with equivalent machine state and diagnosis.

For the launch claim, prioritize **budget-matched solo continuation** (E3). Sequential retry is a second-stage experiment only if the question becomes failure recovery. It is not the control that isolates machine-state value, and it does not match the “parallel universes” comparison unless total budget and information feedback are specified.

### A wrong-diagnosis arm is interesting but not the first ablation

A wrong prescription would measure whether branches inherit and amplify misinformation. That is valuable later. It is less directly tied to the current depth-inversion mechanism than prescriptiveness/full-vs-symptom-only ablation, and it may be interpreted as an artificial prompt-injection robustness test rather than a natural branching measurement.

### More reps of the same uncontrolled cells are lower value than one controlled contrast

Completing `cr-unguided-r2` and `cr-diverse-r2` improves noise estimates, but it does not remove the cross-cell confound. One within-checkpoint minimal-vs-unguided pair is more informative than another like-for-like replication of the current confounded comparison.

## 3-day execution ordering

Assuming the existing harness remains stable and no new fixture engineering is required:

**Day 1 — measurement + causal inversion**

1. Implement mechanism labels and patch persistence checks from `convergence-methodology.md`.
2. Run E1 cache-race.
3. If time remains, start E2 cache-race.

**Day 2 — priming causality + solo economics**

1. Finish/analyze E2.
2. Run E3 budget-matched solo cache-race.
3. Backfill convergence metrics for existing unguided/diverse patches.

**Day 3 — substrate boundary + optional diversity lever**

1. Run E4 dirty-migrate state-artifact inheritance comparison.
2. If budget remains, run E5 cache-race information-asymmetry cell.
3. Freeze the exact table for launch: cell, independent variable, verdicts, mechanisms, BCS/MSJ/ASTDJ, wall time, invalid runs.

## Minimum publishable set

If only three new measurements fit before launch, choose **E1, E2, and E3**. They answer the three strongest reviewer objections:

1. Was the inversion just cross-run noise? (**E1**)
2. Was the shared diagnosis causing the shallow convergence? (**E2**)
3. Does branching beat simply giving one agent more time? (**E3**)

E4 is the most important Boat-specific proof, but it requires the most careful control construction. E5 is valuable only after the basic anchoring mechanism is established.

## Reporting discipline

With one or two reps, do not report percentages as if they are rates. Report exact counts and pair-level evidence:

```text
cache-race E1 r1: minimal FAIL/shallow vs unguided PASS/deep; mechanisms {version-guard} vs {write-serialization, atomic-persistence}; MSJ 0.00; BCS 0.42; EditSim 0.31.
```

Every cell should publish all four outcomes even when they weaken the launch story:

- within-cell convergence/divergence;
- verified pass/fail;
- depth/mechanism;
- budget/time cost.

The contribution is the controlled measurement, not a predetermined direction.
