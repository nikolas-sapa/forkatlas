# forkatlas launch copy — DRAFT v2 for Nikolas review (not posted)

Angle: correlated failure as a measured property of forked coding agents. Not a claim that machine forking is new, not a product pitch. The hook is Knight/Leveson: independent implementations of the same specification failed together more often than independence predicted. forkatlas asks the modern version for agents sharing machine state and diagnosis.

## X post draft (single)

Fresh agents inherited identical post-diagnosis VM state. We varied only their instructions.

Every branch — 7/7 — implemented exactly what the shared diagnosis prescribed. Nothing more, whatever we told them.

When the true fix lived outside the prescription, they failed together.

forkatlas — measuring correlated failure in forked coding agents.

## Thread expansion (if doing a thread)

1/ In 1986 Knight and Leveson showed independently written N-version software failed together more often than independence predicted. Modern parallel-agent scaling makes the same independence assumption. forkatlas measures it in coding agents that share post-diagnosis machine state.

2/ Setup: stop a broken-project VM after diagnosis, fork the disk state, start fresh isolated agent sessions with the same diagnosis but different instructions. Hidden concurrency tests run later in clean verification forks. The machine-forking substrate is not the novelty; the measurement is.

3/ First result — convergence on the prescription is total. Across 7 branches in 4 controlled cells, every single one implemented the mechanism the diagnosis named (version-checked cache fills) — guided or unguided, minimal-patch or free rein. Mechanism-overlap between independently written pairs runs 0.5-0.75 while textual overlap drops as low as 0.08: completely different code implementing the same repair. They are not copying. They are converging.

4/ Second result — survival depends on what the diagnosis does NOT say. The fixture hides a second failure mode (non-atomic persistence) that the diagnosis never mentions. Branches that rediscovered it: 3/3 passed hidden stress. Branches that did not: coin flips. Instructions had no measurable effect on who found it — unguided branches found it 3 times out of 5, guided 0 of 2, and within the same checkpoint the unguided branch missed it too. Depth is not a strategy knob you control. It is a stochastic leak out of the search space the diagnosis built.

5/ Third result — measurement noise is real and we measure it. A branch passed verification with the exact mechanism profile that failed in an earlier cell: the stochastic failure mode makes single-run verification a lottery. The harness now repeats stress probes inside each verification fork and reports pass rates. If your eval does not do this, some of your results are weather.

6/ forkatlas is open: harness, fixtures, dataset, replay instrument. The practical lesson for anyone running parallel agents: forking machine state does not buy diversity, it buys correlated redundancy bounded by whatever brief you handed them. If you want independent hypotheses, you have to break the shared priming — and then measure whether you actually did.

## Honest-caveats line (reply or footnote)

n=small, one agent class, synthetic fixtures, trial-tier factor 2. Matrix branches are fresh agent sessions sharing file-tree state plus written diagnosis, not one continuously forked mind. Cross-cell comparisons are confounded by checkpoint variation; the within-checkpoint control is what complicated the simple story. The harness is the reusable contribution; replicate with your own agents.

## Visuals

1. The mechanism matrix: 7 branches x 6 mechanisms — the table IS the paper
2. The compare view: instrument readings across cells
3. 20-30s replay capture of branches racing (storyboard in demo-storyboard.md)

## What E2 would add if it lands before launch

The prescriptiveness ablation (symptom-only vs full diagnosis) directly manipulates the suspected convergence engine. If symptom-only branches diverge while prescribed branches converge, the "diagnosis-bounded search space" claim graduates from interpretation to demonstrated mechanism.
