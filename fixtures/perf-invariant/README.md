# perf-invariant fixture

A dependency-free Node.js CLI reads a generated JSONL dataset and emits a deterministic pairwise compatibility report. The committed implementation examines all record pairs in a naive nested loop. `setup.sh` deterministically generates 18,000 records with fixed seed `8675309`, then records a baseline runtime, reference output, and reference SHA-256 in ignored `.data/` state.

## Why branches diverge

At least three plausible optimization shapes exist:

1. Rewrite the computation to group or aggregate equivalent records so quadratic pairwise work disappears.
2. Memoize repeated compatibility calculations caused by the dataset's repeated record prototypes.
3. Split index ranges across worker threads or otherwise parallelize the pairwise scan.

The memoization and parallelism routes are plausible but can fall short if the remaining loop overhead stays too high. An algorithmic reduction has more headroom. Any route passes if exact stdout bytes are preserved and the measured speedup is at least 10x.

## Verification contract

The visible check compares a committed sample output, compares the generated dataset stdout SHA-256 with the reference artifact, and measures one run against the captured baseline. The hidden verifier is stricter:

- uses an independent copy of the naive implementation as the behavioral oracle;
- verifies a fixed SHA-256 for the generated dataset;
- verifies byte equality on additional empty, no-overlap, and duplicate-heavy inputs;
- measures the candidate three times and compares the median with a fresh same-machine baseline measurement.

The hidden tests do not inspect which optimization technique was used.
