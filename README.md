# forkatlas

Measured counterfactual branching for coding agents: when does forking reality beat thinking longer?

**Status: pre-launch, under construction. Data not yet published.**

forkatlas freezes a real coding-agent machine at a decision point, forks it into N parallel VM universes on [Boat](https://boat.dev), verifies what each branch produces in clean isolation, and publishes exactly what parallelism costs and buys: wall-clock, VM dollars, tokens, and failure correlation.

See [SPEC.md](SPEC.md) for the technical contract.

## Layout

- `src/` — harness CLI (`fk`)
- `fixtures/` — the pilot tasks (cache-race, perf-invariant, dirty-migrate)
- `ui/` — zero-dependency static replay UI
- `data/` — raw run data (published after redaction review)
- `analysis/` — tables and figures for the writeup
- `docs/` — spike evidence and decisions

## Honest scope limits

Small task sample. One primary harness. Strategy prompts are an experimental variable, not a claim of optimal use. Token-dollar conversion is approximate under subscription plans. Results do not generalize to all agent work. Prior art in machine forking (E2B, Daytona) and agent session forking exists — the contribution here is the measured study and open dataset, not the primitive.
