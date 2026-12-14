# demo video storyboard (draft — refine when matrix completes)

Target: 60–90 seconds. Every frame from real run data. No staging.

## Act 1 — the question (0–8s)
Screen: a coding agent mid-task, test failing red.
Text: "The agent has three plausible fixes. It will pick one. What about the other two?"
Voiceover optional — the visual should carry it.

## Act 2 — the fork (8–18s)
The machine freezes. Split animation: one VM becomes two bit-identical copies.
Overlay proof, not marketing: SHA-256 of file tree, identical across forks (real hashes from a real run).
Text: "Same machine. Same memory. Same everything. Two universes."

## Act 3 — the race (18–40s)
Split screen, real replay UI footage: both branches working (sped up).
Per-branch tickers: wall time, files changed.
Key moment: the two diffs appear side by side.

## Act 4 — the verdict (40–55s)
Hidden verification panel. The punchline — whichever the matrix confirms:
- cache-race cell: BOTH red, same insufficient fix. "Different strategies. Same mistake."
- dirty-migrate cell: BOTH green, same approach. "Different universes. Same solution."

## Act 5 — the claim (55–75s)
The measured thesis on screen:
"Parallel branches of the same agent converge — in failure AND in success.
Forking reality buys redundancy, not diversity.
If you want diversity, you have to inject it."
Receipts line: VM cost per run (~$0.02), zero token cost, dataset link.

## Act 6 — receipts (75–90s)
Fast montage: the invariants (leakage detection catching a theatrical run, tamper rejection, hash mismatches invalidating forks), the rate-limit honesty, the limitations section of README.
End card: repo link. No ask, no pitch.

## Production notes
- Replay UI must render these exact cells — verify visually before filming.
- Capture at quarter-speed playback of real event timing; don't fake simultaneity.
- The convergence-similarity numbers (patch token-jaccard) overlay Act 4 — need patch recovery or fresh cells for that metric.
