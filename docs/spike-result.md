# Fork-fidelity spike — 2026-12-13

Cost: ~100 machine-seconds small (~$0.001-0.002 credit-equivalent). Budget cap was $1. No token spend (no harness configured).

## PASS — disk fidelity across fork

- Source `bx_uzyeh9a6` (small, ttl 900): wrote `~/spike/marker.txt` + `~/spike/state.txt`, then appended to state.txt, then clean stop.
- Fork 1 `bx_n3247yne` and fork 2 `bx_ar73c9wd`: both sha256-identical on both files, including the append made just before stop:
  - marker.txt `ec2e04ff399f...` exact match both forks
  - state.txt `05d033776c...` exact match both forks (content `state-before-prompt` newline `state-after-prompt` newline)
- Conclusion: fork-of-stopped-sandbox is exact for file state, as documented.

## PASS — fork latency order of magnitude

- fork2 create to first successful exec: ~14.4s worst case incl. 4s poll granularity on `small`. Consistent with "ready in seconds". Ready-time instrumentation must measure per-run, not assume.

## PASS — stop/snapshot lifecycle

- stop to snapshot completed ~2s (attempt 10:11:03, completed 10:11:04). Teardown verified: zero active sandboxes after.

## BLOCKED — conversation memory continuation (the critical unknown)

- `boat prompt` fails on all providers tried (codex, claude, pi, opencode): `409 provider_not_configured` — prompting is locked until the provider is configured on the Agents page.
- No harness is configured on this account. Cannot test conversation-survives-fork or token attribution until one is.
- Setup URL from error: https://boat.dev/dashboard?tab=agents

## UNTESTED

- `/ai-usage` per-sandbox token attribution (needs a real prompt first)
- Concurrent same-conversation continuation in 2 forks (the core unknown — needs harness)

## Account/plan facts (affect matrix design)

- accessTier trial: 2 concurrent sandboxes, 5 starts/min, 25/hour, 75/day. creditSecondsPerDollar 100000, balance ~555 hours.
- aiProxy feature unavailable below $500 plan; harness needs the account's own provider credentials.
- Machine types available: small, default (large needs $100+ plan, xlarge $250+).
- Account holder per API: a third-party account (name withheld — this is not Nikolas's account). Flagging once; spend/credits belong to that account.

## UPDATE — core validation complete (same day, +30min)

### PASS — conversation memory survives fork, branches continue independently (THE critical unknown)

- Primed source `bx_cnnrt6vf` with claude-code/haiku: "remember codeword MAGENTA-OTTER-7". Conversation `b197a21c-4848-41a8-a5bf-8044c89c8778`, turn finished.
- Stopped source, forked twice (`bx_3j2tpy3x`, `bx_br4kkcsb`), resumed the SAME conversation id concurrently in both with different suffix instructions.
- Fork 1 replied `MAGENTA-OTTER-7-BRANCH-ONE`, fork 2 replied `MAGENTA-OTTER-7-BRANCH-TWO`. Both recalled the pre-fork codeword; both completed `finished` with no errors.
- Bonus: fork event streams carry full pre-fork history plus their own branch events — replay UI can render branch ancestry natively.
- **Verdict: GO. The artifact's premise is live-validated.**

### OPEN — token attribution

- `boat ai usage <id>` returned zeros for all three sandboxes minutes after prompts (direct anthropic-api-key, proxied:false). Confirmed after 20+ min delay: direct-key usage does NOT report to /ai-usage (still zeros). Session-log parsing is now the primary attribution path, not a fallback. Mitigations: re-check after delay; parse claude-code session logs on-sandbox (files survive fork); worst case report VM cost primary + tokens estimated from harness logs.
- Response events carry model id (`claude-haiku-4-5-20251001`) but no token counts.

### Harness setup fact

- Dashboard not required: `boat ai profile set-key default anthropic-api-key` (stdin) configured the harness headlessly. Key is Nikolas's own Anthropic key stored in the account's default credential profile — values never returned by API; revoke with `boat ai profile rm-key default anthropic-api-key`.
- Devin/SWE-2.1 as in-sandbox agent is impossible: not a Boat provider, not on any router. Harness is claude-code.
