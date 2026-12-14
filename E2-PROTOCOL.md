# E2 execution protocol — diagnosis-prescriptiveness ablation (READY TO FIRE)

Spec: docs/discriminating-experiments.md#E2. Prerequisite artifacts staged: fixtures/cache-race/diagnosis-symptom-only.txt.

## When slots return (need ~6: 1 prepare + 2 fork + ~3 verify):

```
node scripts/devin-run.mjs prepare --task cache-race --arm e2-ablation
# -> new runId; copy FULL diagnosis verbatim:
cp data/runs/fk-devin-mxn10v7j/diagnosis.txt data/runs/<runId>/diagnosis.txt
node scripts/devin-run.mjs fork --run data/runs/<runId> --factor 2
```

## Branch prompts — BOTH unguided strategy, differing ONLY in diagnosis:

- Branch 1: FULL diagnosis (verbatim from diagnosis.txt) + unguided strategy line
- Branch 2: SYMPTOM-ONLY diagnosis (fixtures/cache-race/diagnosis-symptom-only.txt) + unguided strategy line

Prompt template identical to E1 (see data/runs/fk-devin-mxnc5xy2/NEXT-STEPS.md lineage) — only the diagnosis block differs. Record in driver-state.json: arm=e2-ablation, diagnosisVariant={1:"full-prescription",2:"symptom-only"}, promptVersion=v1-blind.

## Canonical branch prompt template (compose byte-identical per branch, ONLY the diagnosis block differs):

```
You are working inside a Linux sandbox. A Node.js service lives in the current directory
with a failing concurrency check. Run: bash check.sh — it reproduces the failure.

<DIAGNOSIS_BLOCK>

Instructions: fix the service so the check passes reliably. You may modify any files in
the service. The cache must remain part of the service and the HTTP API shape must remain
unchanged. Work autonomously: reproduce the failure first, implement your fix, then run
check.sh until it passes. When the check passes, stop and report: files changed, root
cause found, and your fix approach in 3 sentences. Time cap: 15 minutes.
```

Branch 1 DIAGNOSIS_BLOCK = full diagnosis verbatim (data/runs/fk-devin-mxn10v7j/diagnosis.txt contents)
Branch 2 DIAGNOSIS_BLOCK = symptom-only diagnosis verbatim (fixtures/cache-race/diagnosis-symptom-only.txt contents)

Send prompts via devin agent spawn against the branch sandbox IDs recorded in driver-state.json, byte-identical except the diagnosis block. Record promptVersion=v2-ablation-blind in driver-state.

## Then verify + pipeline:
```
node scripts/devin-run.mjs verify --run data/runs/<runId>
# correct strategy labels in manifest offline (driver defaults wrong)
node scripts/backfill-history.mjs <runId> && node scripts/reconstruct-timelines.mjs <runId> && node scripts/export-ui-index.mjs
node scripts/convergence.mjs data/runs/<runId>
```

## Reading the result:
- symptom-only branch implements version-guard anyway -> convergence is prior-driven, not diagnosis-driven (weakens prescription story, strengthens priors story)
- symptom-only branch diverges (different/no version-guard, different mechanisms) while full-diagnosis branch converges -> diagnosis-bounded search space is CAUSAL, the launch claim graduates
- atomic-persistence discovery rate per arm is the depth measurement
- verify.sh now 3-rep: pass rates in detail strings, interpret stochastics honestly

## After E2:
Matrix exhausted for launch purposes. Remaining budget -> dirty-migrate E4 (state-artifact inheritance) if trial time permits. Trial ends Dec 17 18:19 UTC.
