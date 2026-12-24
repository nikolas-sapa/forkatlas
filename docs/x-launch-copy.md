# forkatlas X-launch package — copy, script, disclosure framing

Slot: Tuesday Dec 16, 18:00–19:00 EET. Format: native video main post, links in first reply.
Voice: engineer reporting measurements, not marketing. Caveats stated as a flex.

---

## 1. HOOK OPTIONS (pick one — the first line decides everything)

**A — the inversion hook (recommended):**
> i told one coding agent exactly how to fix the bug. i told the other one nothing. the one that knew less fixed more.

**B — the convergence hook:**
> i forked a broken machine into parallel universes and raced 7 coding agents. different instructions, different strategies, different diagnoses. they all built the same fix.

**C — the steering hook:**
> you cannot steer parallel coding agents through prompt text. i measured it.

**D — the bet hook:**
> parallel agents are not independent bets. they don't just fail together — they repair together, and no instruction i've tried changes it.

A is the strongest: specific, paradox-shaped, makes the scroll stop. B is the widest funnel but slower. Use A as post line 1, B as the video voiceover line 1 (they reinforce).

---

## 2. MAIN POST COPY (body — no links, video attached)

### Variant 1 — recommended, tight

```
i told one coding agent exactly how to fix the bug. i told the other one nothing. the one that knew less fixed more.

i forked a broken machine into identical universes and raced fresh agents to green. controlled everything: instructions, strategies, diagnoses.

7/7 branches built the same repair mechanism. 0.75 mechanism overlap, 0.10 line overlap — the same fix in almost no shared code.

then the ablation: one branch gets the full mechanism prescription. the other gets only symptoms — "reads sometimes return stale versions."

the symptom-only branch built the same mechanisms anyway. then it kept digging and fixed a failure mode the prescription never mentions — one the prescribed branch never found.

they don't build what you tell them. they build what their priors carry.

verification is the only ground truth.

(video: the race, replayed)
```

### Variant 2 — measurement-forward, for the devtools crowd

```
forked a broken service into byte-identical machines. raced parallel coding agents. measured what they actually built, not what they reported.

result 1: instruction diversity is cosmetic. minimal-patch vs root-cause vs test-first vs unguided — same mechanisms in every branch.

result 2: the diagnosis doesn't steer either. symptom-only branches implement the same repair as prescription-carrying branches. MSJ 0.75.

result 3: depth varies independently — and the prescription may cap it. the symptom-only branch found a failure mode the diagnosis never mentioned.

green checkmarks tracked none of this. hidden stress verification did.

(video)
```

Variant 1 for the main post. Variant 2 kept in reserve as a follow-up post or for a devtools-specific retweet/quote later.

---

## 3. FIRST REPLY (links + citations + honesty — post within 60s of main)

```
instrument + data + harness, all open:

repo: github.com/nikolas-sapa/fork-atlas-replay
live instrument: nikolas-sapa.github.io/fork-atlas-replay

honest scope: small n, mechanistic not statistical claims, verdicts from hidden stress tests not self-reports. the depth inversion is one pair — hypothesis-grade, replication running.

independent convergent work we found in pre-launch diligence: the disclosure effect in LLM root-cause analysis (Krishnan 2026) — naming one fault suppresses hidden-fault recall in diagnosis. we show the same shape inside implementation branches. also: n-version programming with coding agents (common-mode failure; we're the repair-side dual), knowledge-conflict lit on priors beating context.

we pre-registered the ablation dec 14 (git log) and executed before reading any of it.
```

---

## 4. VIDEO SCRIPT — voiceover timed to instrument beats (~90s target)

Capture at https://nikolas-sapa.github.io/fork-atlas-replay/. Natural speech 1.0x,
dead air 1.2–1.3x max. Money beats: replay + matrix.

**[0:00–0:08] hook — black or hero frame**
"two coding agents. same broken machine. one gets the full diagnosis — the file, the mechanism, the fix family. the other gets three lines of symptoms. watch."

**[0:08–0:20] fork tree scroll — primed source into two universes**
"this machine is forked into identical universes — byte-identical, hash-verified. fresh agents race to green. no shared memory, no communication."

**[0:20–0:38] replay transport — branches transition queued→working→verified**
"the race, compressed forty-six minutes into seconds. both branches reach green. both report deep, correct fixes — version-guarded caches, serialized writes."

**[0:38–0:55] compare view — the ablation readouts**
"but look at what they built. the prescription branch fixed exactly what the diagnosis described — and stopped. the symptom-only branch built the same mechanisms — then kept digging."

**[0:55–1:15] matrix — the money shot, zoom on atomic-persistence column**
"every patch reduced to its mechanisms. seven branches, two instruction conditions — same repair every time, almost no shared code. and the only branch that found the undiagnosed failure mode is the one nobody told."

**[1:15–1:30] receipts/verification stamps — credibility close**
"every verdict from hidden stress tests in clean forks — never the agent's own report. data, harness, instrument — all open. link in the reply."

Optional end card: ocean-blue dithered fork glyph on cream, one line — "they build what their priors carry."

---

## 5. DISCLOSURE / INDEPENDENCE FRAMING — the honest position, verifiable

Facts (all git-verifiable):
- E2 ablation spec + symptom-only artifact committed **Dec 14** (e76d91e) — before execution, before any prior-art scan
- E2 executed Dec 15 ~06:52 UTC; results analyzed same morning
- Prior-art scan ran Dec 15 AFTER the results — found Krishnan disclosure-effect paper

The honest sentence (use in reply and anywhere challenged):
> "we pre-registered this ablation in the repo before running it and found the disclosure-effect paper in pre-launch due diligence afterward. independent convergent evidence is a feature, not a threat — the effect now exists in diagnostic recall (theirs) and implementation branches (ours)."

Never write: "first", "novel discovery of anchoring", "new paradigm". Always write: "consistent with", "convergent evidence", "we are not aware of prior work measuring mechanism convergence across repair branches".

---

## 6. PRODUCTION CHECKLIST (launch eve + day-of)

eve (tonight):
- [ ] capture demo at the live instrument — script above beats 1:1
- [ ] edit: 1.0x speech, dead-air 1.2–1.3x, real cursor, native mp4 ≤90s
- [ ] final read of main post copy aloud — cut anything that sounds like marketing

day-of (Tuesday):
- [ ] 18:00–19:00 EET window open: post native video + variant 1 copy
- [ ] within 60s: first reply with links + citations
- [ ] 2–3h reply window: every substantive comment
- [ ] log engagement; +24h decide on ≤60s cutdown
