# forkatlas launch copy — DRAFT for Nikolas review (not posted)

Angle: measurement discipline + a counterintuitive behavioral finding. Not a product pitch — a "we measured something nobody had measured" post, in the lineage of Anicet's CPU-vs-GPU post.

## X post draft (single, ~260 chars)

We forked a running coding agent into parallel VM universes and measured what changes.

Answer: nothing you want. Both universes converge — same files, same fix, even when told different strategies.

But the ones told NOTHING went deeper than the ones told how.

forkatlas — receipts inside.

## Thread expansion (if doing a thread)

1/ An agent stuck on a bug has 3 plausible fixes. It picks one. What if you could freeze the machine mid-thought and try all three in parallel universes? Boat makes this real — VM-level forks, bit-identical state. We built forkatlas to measure when it's worth it.

2/ First surprise: the universes converge. Different strategies injected per branch — both branches write the same fix. Same 3 files. Token overlap 0.75. Even with zero guidance, two independent copies independently write mutex serialization + atomic writes.

3/ Second surprise — the inversion: branches TOLD how to fix it converged on a shallow patch (the diagnosis implemented verbatim) and failed hidden verification. Branches told NOTHING went beyond the diagnosis and passed. Instructions narrowed the search; free priors wandered further.

4/ The measurement discipline is the point: hidden verification in clean forks, prime-leakage detection, test-tamper rejection, correlated failure counted as a first-class result. Cost per experiment: ~$0.02 of VM time, zero token spend.

5/ forkatlas is open: harness, fixtures, dataset, replay instrument. Forking reality buys redundancy, not diversity. If you want diversity, inject it — and even then, watch what the shared priming does.

## Honest-caveats line (reply or footnote)

n=small, one agent class, synthetic fixtures, trial-tier factor 2. The harness is the reusable contribution; replicate with your own agents.

## Visuals

1. The compare view: diverse 0/2 red bars vs unguided 2/2 green — the inversion as instrument readings
2. The fork tree: connectors splitting from primed snapshot, hash-matched
3. 20-30s replay capture of both arms racing (storyboard in demo-storyboard.md)
