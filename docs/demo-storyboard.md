# demo video storyboard (v2 — depth-inversion narrative, chart-room UI)

Target: 60–90 seconds. Every frame from real run data. No staging.

## Act 1 — the question (0–8s)
Screen: a coding agent mid-task, test failing red.
Text: "The agent has three plausible fixes. It will pick one. Do the other two branches think differently?"

## Act 2 — the fork (8–18s)
The sandbox is stopped and checkpointed. Split animation: one file-tree state becomes two hash-matched VM forks.
Overlay proof, not marketing: SHA-256 of file tree, identical across forks (real hashes from a real run).
Text: "Same files. Same diagnosis. Fresh isolated agents. Two counterfactual branches."

## Act 3 — the race (18–38s)
Chart-room replay UI footage (the real artifact): fork connectors splitting from the primed snapshot, both branches working on the wall-clock timeline, sped up. Real relative timestamps. Real command history driving the replay.

## Act 4 — the verdicts (38–58s)
Three beats, all real data:
1. cache-race diverse r1: BOTH branches FAIL — same insufficient fix. "Different strategies. Same mistake."
2. cache-race unguided r1: BOTH branches PASS — same deep fix. "No guidance at all. Same solution."
3. The inversion spelled out: in the measured cache-race pair, the arms TOLD how to fix it converged shallow and failed; the arms told nothing converged deep and passed. Quantified for the analyzed unguided pair: same 3 files modified, token-Jaccard 0.75, line-Jaccard 0.35 — overlapping approach, independently written.

## Act 5 — the claim (58–75s)
The measured thesis on screen:
"Parallel branches sharing machine state and diagnosis can converge — in failure AND in success.
Machine-state forking does not automatically buy diversity.
In this cell, instructions narrowed the search: the branches told less discovered more."
Receipts line: VM cost per run (~$0.02), no direct branch API-token bill in the zero-credential configuration, hidden-test verification in clean forks, dataset link.

## Capture notes (Dec 15–16 window, before trial expiry Dec 17 18:19 UTC)
- Capture machine: any sandbox works for UI footage — the replay UI is static files + exported JSON, no live sandboxes needed. Only NEW experiment runs need Boat.
- Screen record at 1440x900, the viewport the chart-room layout is tuned for.
- Use run fk-devin-mxn10v7j for the unguided ALL-PASS beat, fk-devin-mxmw28i2 for the diverse ALL-FAIL beat.
- Drawer close-up on the verification detail line: "64 interleaved reads and 4 writes consistent; correctness table satisfied" — the receipt that hidden verification is real.
