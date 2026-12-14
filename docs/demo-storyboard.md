# demo video storyboard (v4 — mechanism-matrix narrative, light chart-room UI)

Target: 60–90 seconds. Every frame from real run data. No staging. The UI is static files — capture needs no live sandboxes.

Serve: `cd ~/Developer/forkatlas && python3 -m http.server 8642` (or the running server). Base URL: `http://localhost:8642/ui/`. Viewport 1440×900.

## Act 1 — the question (0–8s)
Screen: terminal or editor with a failing concurrency check.
Text: "The agent has three plausible fixes. It picks one. Would a forked copy of the same machine pick differently?"

## Act 2 — the fork (8–18s)
URL: `http://localhost:8642/ui/?run=fk-devin-mxn10v7j`
Beats: the cream primed-source card with its ledger rows, the curved connectors splitting to the two branch cards through the depth-sounded lane, hash-match chips, the verification stamp visible inside each card (`64 interleaved reads and 4 writes consistent…`).
Text: "Same files. Same diagnosis. Fresh isolated agents. Two counterfactual universes."
Capture move: slow scroll or static hold, 6–8s.

## Act 3 — the race (18–36s)
Same URL. Beats: press play on the replay scrubber; branches light up in real wall-clock phases — the blue agent-work bars sweep into the green verification slices. 140× compression covers a 20-minute branch in ~9 seconds.
Text: "Both branches race the same broken machine state. Every command is real — the replay is driven by captured histories."

## Act 4 — the matrix (36–58s) ← THE CORE
URL: `http://localhost:8642/ui/matrix.html`
Beats: the compass rose top-right, hold on the full matrix 4–5s, then slow zoom/pan down the version-guard column (solid green, 7/7 rows), then across the atomic-persistence column (sparse), then the verdict column.
Text beats:
1. "Every branch implemented exactly what the shared diagnosis prescribed. Seven for seven."
2. "Survival depended on what the diagnosis never mentioned."
3. "Instructions didn't decide who found it."

## Act 5 — the verdicts as instruments (58–70s)
URL: `http://localhost:8642/ui/?compare=fk-devin-mxmw28i2,fk-devin-mxn10v7j` (or open compare from the header and pick the two runs)
Beats: the dithered red 0/2 bar next to the green 2/2 bar, the convergence telemetry panels underneath (MSJ 0.50 sample, token/line Jaccards).
Text: "Correlated failure, measured. Not assumed."

## Act 6 — the claim (70–85s)
On screen:
"Branches sharing machine state and diagnosis converge on the prescription — whatever you tell them.
When the true fix lives outside the prescription, they fail together.
Forking buys correlated redundancy, not diversity. Break the shared priming — then measure whether you did."
Receipts: click a branch card — the drawer slides in as a branch receipt: identity grid, terminal-style event log with `$` prompts, patch statistics. Harness + dataset + replay instrument open; hidden verification in clean forks; 3-rep stress repetition; ~$0.02 marginal VM cost per cell.

## Capture notes (before trial expiry Dec 17 18:19 UTC — though UI capture needs no trial)
- Programmatic capture not required — manual screen recording is fine; the UI is stable and static.
- Retake any take with visible loading flicker.
- The matrix page is the money shot. If time is short, capture Acts 2+4 only.
- If E2 lands before capture, regenerate the matrix (`node scripts/build-matrix.mjs`) and re-export (`node scripts/export-ui-index.mjs`) first.
