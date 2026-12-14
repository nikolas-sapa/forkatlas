# forkatlas × Boat positioning

Date: 2026-12-14. Source basis: [docs.boat.dev](https://docs.boat.dev/), DigitalOcean Harness Runtime documentation, StateFork/Waypoint, Graviet & Shah, and the current forkatlas matrix evidence.

## Executive verdict

Boat is a useful **stopped-disk counterfactual branching substrate** for coding agents. It is not a live-machine checkpointing substrate in the strong CRIU/process-memory sense. forkatlas should say that plainly.

Boat persists the filesystem state that matters most for repository repair: workspace files, `.git`, installed packages, database files, user service definitions, Docker volumes/containers, and durable runtime artifacts. It does not preserve RAM, running manual processes, open sockets, terminal process state, machine identity, `/tmp`, or last-minute writes to a running machine. StateFork/Waypoint is technically ahead on observation-equivalent process/session restore. DigitalOcean Harness Runtime is ahead as a productized managed agent-session checkpoint/fork API and claims machine-state capture, though persistent-workspace and transcript semantics are more nuanced than its tutorial prose.

That gap matters, but it does not invalidate forkatlas. Most coding-agent progress is deliberately materialized into files: source edits, dependency installs, migrations, generated artifacts, database files, test outputs. forkatlas's matrix is specifically a **stopped-disk branching experiment**, and Boat is a credible substrate for that narrower claim. The open empirical question is not whether Boat can fork bits on disk. It is whether inheriting those disk bits adds measurable value beyond a written diagnosis and a reconstructed repository.

## What Boat actually provides

From the Boat filesystem/docs model:

- `boat stop` writes a final disk snapshot; incremental snapshots are also written about once per minute while a sandbox runs.
- `boat resume` restores the saved filesystem onto the same sandbox.
- `boat fork` creates a new independent sandbox from the source sandbox's latest snapshot.
- A fork receives a separate copy of the disk. Writes do not copy back to the source or sibling forks.
- Every resume/fork gets a new IP address and fresh processes. systemd services enabled before snapshotting are started again.
- Snapshots save `/home`, user-created root-level directories, Docker named volumes, Docker containers and tagged images, and user modifications under `/etc`, `/usr`, `/opt`, `/root`, `/srv`, and `/var`.
- `.git` is always included. `.boatignore` controls exclusions; `.gitignore` is not consulted.
- Snapshots do not save running program memory, open ports, `/tmp`, `/var/tmp`, `/var/cache`, machine hostname/IP/SSH identity, most caches, Docker build cache, or untagged Docker images.
- Forking a running sandbox can miss very recent writes because snapshots are periodic. forkatlas's stop-then-fork discipline avoids the worst version of this race, but exact snapshot freshness should still be verified empirically.

Therefore Boat's strongest honest guarantee is:

> A stopped or quiescent sandbox can be copied into independent machines whose durable filesystem state matches the source snapshot closely enough for the captured file-tree hash to verify.

It is not honest to infer from docs alone that Boat provides observation-equivalent restore of a live computation. forkatlas measured file-tree equality in stopped sandboxes, not memory/register/socket continuity.

## Comparison with DigitalOcean Harness Runtime

DigitalOcean Harness Runtime publicly ships checkpoint/restore/fork/rollback as a managed agent primitive. Its product guide describes checkpoints as capturing “the whole machine,” including workspace files and live memory, and describes rollback/fork as restoring a sandbox to an exact machine state. Its checkpoint API documentation is more precise: checkpoints capture machine state, while persistent workspace files are managed by the workspace itself and are not forked or rolled back. Forks are limited to four child sessions per source. Public how-to material demonstrates branching a Claude Code machine into multiple optimization attempts and starting each fork as a fresh conversation/session lineage.

Compared with Boat:

| dimension | Boat | DigitalOcean Harness Runtime |
|---|---|---|
| disk snapshot/fork | yes, documented and central | yes, productized |
| live memory/process restore | not documented, not in snapshot model | claimed in guide, exact API semantics require product validation |
| workspace persistence nuance | ordinary filesystem/disk model | persistent workspace excluded from checkpoint API semantics |
| fork fanout | no public hard-coded four-fork product limit evident in docs | max 4 child sessions |
| integrated agent runtime | no built-in agent loop | managed agent sessions, event stream, tool execution, checkpoint API |
| transcript/conversation forking | not a core documented primitive; integrated-harness behavior must be tested empirically | how-to forks start fresh transcripts; event cursor lineage exists but does not prove memory transfer |
| open self-hosted experimentation | CLI/API-friendly, cheap sandbox substrate | managed platform coupling |

DigitalOcean already occupies the broad commercial claim “fork an agent environment into parallel attempts.” forkatlas cannot claim that capability is novel. Boat's opportunity is not to out-market DigitalOcean on generality. It is to be the simpler artifact-centric substrate whose behavior can be measured precisely and cheaply.

## Comparison with StateFork/Waypoint

StateFork separates logical branching policy from physical state materialization. Waypoint is built around **observation equivalence**: after restore, future actions should produce the same observations they would have produced in the original execution. Its execution-session model includes:

1. filesystem state;
2. terminal-session state;
3. process/application memory;
4. local service/network state.

Waypoint uses filesystem layering plus process checkpointing and persistent terminal-compatible command sessions. The paper's manual labeling of 77 Terminal-Bench tasks found filesystem state relevant in 100%, terminal-session state in 67.53%, process/application memory in 16.88%, and local service/network state in 14.29%. It explicitly criticizes filesystem-only snapshots for losing shell and process state.

Against that taxonomy, Boat covers the first layer strongly and parts of the fourth indirectly:

- **Filesystem:** strong fit, with caveats for `/tmp`, caches, machine identity, and snapshot freshness.
- **Terminal session:** weak/nonexistent as a continuous shell-state guarantee. forkatlas's matrix avoids this by using fresh agents and explicit `boat exec` commands rather than continuing one interactive terminal.
- **Process/application memory:** absent. Manual processes do not resume. This is the clearest technical gap.
- **Local service/network state:** partial. systemd services and Docker containers can restart, but live sockets, ephemeral network state, external service state, and in-memory service state are not captured.

So yes: **Boat is behind Waypoint on live process state.** There is no honest way around that. The useful question is whether that deficit is decisive for coding-agent workloads. Often it is not, because agents encode progress in files and can restart services. Sometimes it is decisive: a database server with dirty in-memory state, a debugger/REPL session, a browser session, a dev server holding module state, or a long-running process mid-computation cannot be faithfully forked from disk alone. forkatlas's current fixtures deliberately live mostly in the disk-materialized regime, so they do not stress this boundary.

## Which forkatlas findings are evidence for a Boat-style substrate

Separate direct substrate evidence from behavioral findings.

### Direct evidence already present

1. **Stopped fork file-tree fidelity.** The fork phase captured the checkpoint file-tree hash and verified branch equality before launching agents. That is direct evidence for the narrow disk-state guarantee used by the experiment.
2. **Fast operational fork latency.** The initial benchmark measured roughly 14.4 seconds to branch-ready in the relevant early test. If replicated across the matrix, this is useful economics evidence: branching is cheap relative to agent thinking time.
3. **Clean-fork hidden verification.** Verification forks are themselves independent Boat sandboxes created from the stopped source state. The harness therefore dogfoods Boat as both treatment environment and verification isolation boundary.
4. **MAGENTA-OTTER-7 memory spike.** In the separate integrated-harness spike, conversation state survived fork and branches continued independently. That is evidence that some artifact-level integrated-agent state can persist on disk, but it is not evidence of live process checkpointing and is not the matrix mechanism.
5. **Dirty-state repair success.** The dirty-migrate unguided/diverse outcomes show branches can successfully repair disk-resident database/file state in forked environments. This is consistent with a Boat-style substrate being useful. It is not yet proof that snapshot inheritance is necessary, because fixture setup may reconstruct the same dirty state and no no-artifact/git-only control has been run.

### Behavioral evidence that is valuable but not proof of substrate value

1. **Semantic/mechanism convergence despite divergent labels.** This is evidence about model priors and shared priming, not evidence that machine-state forking itself is valuable.
2. **Correlated shallow failure.** This is a warning against naive parallel branching. It makes forkatlas useful to Boat as an independent measurement artifact, but it is not a sales claim.
3. **Depth inversion in the preliminary cache-race cells.** If it survives controlled replication, it shows branching can amplify or preserve anchoring effects. Again, this is behavioral evidence, not substrate necessity evidence.

The important blunt sentence is: **forkatlas currently demonstrates that Boat disk forks are usable for controlled counterfactual branching; it does not yet demonstrate that using the inherited disk state beats reconstructing the task from text/repo state.**

## The Graviet dirty-state boundary condition

Graviet & Shah provide the cleanest theoretical frame for where Boat should matter. Their custom SQLite-outside-git task was designed so progress could not be reconstructed from a single repository diff. Full sandbox snapshots solved 4/5 while clean restarts and git-diff restarts solved 0/5; in their broader pre-registered Terminal-Bench comparison, independent retry often beat snapshot branching. The boundary condition is not “agents” or “coding.” It is **where the decision-relevant state lives**.

forkatlas's dirty-migrate fixture is intentionally in the favorable zone for Boat:

- SQLite database bytes live under `.state`, outside git;
- uploaded asset bytes live outside git;
- migration consistency, checksums, orphan files, and restart behavior depend on durable runtime state;
- hidden verification exercises restart/reseed behavior rather than only repository compilation.

But there is an important validity caveat: because fixture setup deterministically creates the dirty state, “fresh setup” is not the same as “git-only reconstruction.” A fresh sandbox can reproduce the dirty fixture without needing a snapshot. Therefore dirty-migrate success inside a fork is evidence of compatibility, not yet evidence of necessity.

The missing discriminating measurement is state-artifact inheritance: after diagnosis, leave realistic investigation residue on disk (schema dumps, consistency scans, API observations, generated migration analysis), then compare a fork that inherits those artifacts against an equally informed fresh agent that receives the same written diagnosis but not the machine residue. That directly tests the Boat value proposition in a coding-agent workflow.

## What measurement would make forkatlas compelling proof-of-work for Boat

A Boat-citable artifact should measure the substrate boundary, not merely say “we forked VMs.” The strongest package has four parts.

### 1. State-inheritance value measurement

For dirty-migrate, compare at fixed diagnosis and wall budget:

- **full inherited disk state** including realistic diagnostic artifacts;
- **same written diagnosis without artifacts**;
- optionally **git-only/no-dirty-state reconstruction**.

Report hidden pass/fail, time-to-first-visible-pass, mechanism depth, number of exploration commands, and patch convergence. This is the exact Graviet boundary condition translated into a modern coding-agent substrate. A positive result is directly useful to Boat. A negative result is still useful because it shows when textual diagnosis is enough.

### 2. Process-state boundary probe

Construct a small task or fixture variant with two kinds of state:

- durable state in files/SQLite/systemd/Docker;
- live-only state in a manually started process memory or socket/session.

Then measure which observations survive fork. This would tell Boat exactly where disk snapshots cease to be observation-equivalent. StateFork has a taxonomy and labels, but not necessarily Boat-specific empirical boundaries. A table such as the following is highly citable:

| state type | survives Boat fork? | observation drift | consequence |
|---|---:|---|---|
| git/workspace files | yes/no + hash evidence | none/... | repo edits preserved |
| SQLite file state | yes/no + checksum evidence | none/... | migration state preserved |
| systemd service | restarts yes/no | process id/socket/state changed | service continuity partial |
| manual process memory | no/yes | exact behavior | live computation not forkable |
| `/tmp` artifact | no/yes | missing file | ephemeral state lost |
| Docker volume/container | yes/no + checksum/status | restart vs live continuity | container state nuance |

Negative results here are not anti-Boat. They are precise product evidence.

### 3. Fork economics under controlled branching

Measure fork-create-ready latency distribution, snapshot finalization failure rate, initial hash mismatch rate, VM cost per branch, verification overhead, and cost per verified solution. Compare a two-branch cell with a budget-matched solo control. This turns “forking is cheap” into a defensible operational claim rather than a vibe.

### 4. Correlated-failure/semantic-convergence matrix

Boat should care because the behavioral result is product-relevant: if two branches usually produce the same shallow patch, then naive parallel fork UX may sell redundancy as diversity. forkatlas can become the independent evidence base for designing better branching interfaces: inject diverse hypotheses, allocate complementary probes, or use verifier feedback rather than merely cloning the machine.

This is valuable even though it is not evidence that snapshots preserve state. It is evidence about what users get after state is preserved.

## Does live process state matter for coding-agent workloads?

Yes, but unevenly.

For repository-centric coding tasks, the most valuable state is usually durable:

- edited source files and git history;
- installed packages and lockfiles;
- generated migrations;
- SQLite/database files;
- test fixtures and uploaded artifacts;
- service configuration;
- Docker volumes/images.

Boat handles much of this. Fresh coding agents can inspect the filesystem and restart services, so lack of process memory often does not block progress. The current matrix further reduces the importance of terminal/process continuity by using fresh subagents rather than a continuously forked integrated mind.

But process state matters in important exceptions:

- in-memory database/cache contents not yet flushed;
- debugger, REPL, Jupyter, browser, or shell sessions where the valuable state is interaction history plus live heap;
- dev servers with hot-module state;
- local network service state and open connections;
- long-running computations whose output is not yet materialized;
- tasks where reproducing the state requires replaying expensive or nondeterministic actions.

StateFork's own labels suggest these are not exotic edge cases: process/application memory was manually judged relevant in about 17% of Terminal-Bench tasks and local service/network state in about 14%. Terminal-Bench is not the same distribution as coding-agent repair, but it is enough to reject the claim that filesystem snapshots are universally sufficient.

The correct positioning is therefore:

> Boat is sufficient for counterfactual branching over disk-materialized coding-agent work. It is not sufficient for faithful mid-computation branching of live processes. forkatlas measures the first regime and should explicitly test the boundary of the second.

## Recommended language for forkatlas/Boat materials

Use:

- “stopped-disk counterfactual branches”
- “file-tree-hash-matched forks”
- “durable filesystem state”
- “fresh independent agent sessions seeded with the same disk state and diagnosis”
- “observation equivalence was not tested for live process memory”

Avoid:

- “bit-identical universes”
- “same memory, same everything”
- “exact machine state” without qualification
- “live forking”
- “the agent's mind was copied”
- “snapshots are necessary because dirty state lives outside git” unless the reconstruction control has actually been run

## Primary substrate sources

- Boat: [Snapshots](https://docs.boat.dev/snapshots), [What a snapshot saves](https://docs.boat.dev/snapshots/whats-saved), [Stop a sandbox](https://docs.boat.dev/snapshots/stop), [Resume, fork and restore](https://docs.boat.dev/snapshots/resume-and-fork), [FAQ](https://docs.boat.dev/faq).
- DigitalOcean: [How to Checkpoint, Fork, and Roll Back Sessions](https://docs.digitalocean.com/products/managed-agents/agent-harness-runtime/how-to/checkpoint-fork-rollback-sessions/), [Harness Runtime API](https://docs.digitalocean.com/reference/api/reference/harness-runtime/), [Persistent Workspaces API](https://docs.digitalocean.com/reference/api/reference/harness-runtime-workspaces-public-preview/), [`doctl harness-runtime fork`](https://docs.digitalocean.com/reference/doctl/reference/harness-runtime/fork/).
- StateFork/Waypoint: [arXiv:2609.38648](https://arxiv.org/abs/2609.38648).
- Graviet & Shah: [arXiv:2610.13841](https://arxiv.org/abs/2610.13841).

## Bottom line

Boat is behind StateFork/Waypoint on live process and terminal-session fidelity, and behind DigitalOcean as a fully managed checkpoint/fork agent product. It is still a credible substrate for the narrower and scientifically cleaner question forkatlas actually asks: what happens when fresh coding agents inherit the same durable machine state and priming, then work independently? The strongest Boat story is not “we copied memory.” It is “we made durable agent work cheaply forkable and measurable, and forkatlas quantified both the value and the correlated-failure ceiling of that capability.”

**If forkatlas measures only three more things before launch, they should be (1) within-checkpoint minimal-vs-unguided causal contrast, because the current depth inversion is cross-run confounded; (2) full-prescription versus symptom-only diagnosis, because the shared diagnosis may be the real convergence engine; and (3) inherited diagnostic-artifact state versus the same written diagnosis without artifacts on dirty-migrate, because that is the exact disk-state boundary where a Boat-style substrate should prove its value.**
