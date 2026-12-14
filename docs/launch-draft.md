# forkatlas launch copy — DRAFT for Nikolas review (not posted)

Angle: correlated failure as a measured property of forked coding agents. Not a claim that machine forking is new, not a product pitch. The hook is Knight/Leveson: independent implementations of the same specification failed together more often than independence predicted. forkatlas asks the modern version for agents sharing machine state and diagnosis.

## X post draft (single)

Fresh agents inherited identical post-diagnosis VM state. We changed only their fix instructions.

They still converged: same files, same shallow fix, same hidden failure.

Unguided branches went deeper.

forkatlas — measuring correlated failure in forked coding agents.

## Thread expansion (if doing a thread)

1/ In 1986 Knight and Leveson showed independently written N-version software failed together more often than independence predicted. Modern parallel-agent scaling makes the same independence assumption. forkatlas measures it in coding agents that share post-diagnosis machine state.

2/ Setup: stop a broken-project VM after diagnosis, fork the disk state, and start fresh isolated agent sessions with the same diagnosis but different fix instructions. Hidden tests run later in clean verification forks. The machine-forking substrate is not the novelty; the measurement is.

3/ First surprise: convergence. In the cache-race diverse cell, both branches wrote the same insufficient fix and failed hidden concurrency verification. In the quantitatively analyzed unguided pair, added-token Jaccard was 0.75 and added-line Jaccard 0.35: overlapping approach, not copied text.

4/ Second surprise — the inversion: branches TOLD how to fix it converged on a shallow patch (the diagnosis implemented verbatim) and failed hidden verification. Unguided branches in the measured cell went beyond the diagnosis and passed. Instructions narrowed the search; free priors wandered further. Small n, so this is a preliminary anomaly, not a law.

5/ The measurement discipline is the point: semantic convergence and correlated failure as primary outcomes; controlled post-diagnosis branches; clean-fork hidden verification; prime-leakage detection; test-tamper rejection. Marginal measured VM cost about $0.02 per experiment, with no direct branch API-token bill in the zero-credential configuration.

6/ forkatlas is open: harness, fixtures, dataset, replay instrument. Forking machine state does not automatically buy diversity; sometimes it buys correlated redundancy. If you want independent hypotheses, inject real diversity — then measure whether you got it.

## Honest-caveats line (reply or footnote)

n=small, one agent class, synthetic fixtures, trial-tier factor 2. Matrix branches are fresh agent sessions sharing file-tree state plus written diagnosis, not one continuously forked mind. The harness is the reusable contribution; replicate with your own agents.

## Visuals

1. The compare view: diverse 0/2 red bars vs unguided 2/2 green — the inversion as instrument readings
2. The fork tree: connectors splitting from primed snapshot, hash-matched
3. 20-30s replay capture of both arms racing (storyboard in demo-storyboard.md)
