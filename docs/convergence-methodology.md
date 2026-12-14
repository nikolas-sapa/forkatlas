# forkatlas convergence methodology

Date: 2026-12-14. Status: proposed measurement standard for the next matrix cells.

## Executive verdict

The current metrics — file overlap, added-token Jaccard, and added-line Jaccard — are useful **surface/location evidence**, but they cannot by themselves distinguish semantic convergence from textual coincidence. The defensible standard is a metric vector, not one composite score:

1. **Behavioral convergence** — do both patched systems produce the same canonical outcomes on the same probes? This is the strongest semantic evidence and follows AlphaCode/test-based patch clustering.
2. **Mechanism convergence** — do both patches select the same repair mechanisms from a pre-registered fixture-specific mechanism taxonomy?
3. **Structural patch convergence** — how similar are the patch-induced AST changes after subtracting everything inherited from the checkpoint?
4. **Surface coincidence controls** — file Jaccard, canonical-token edit similarity, added-token/line Jaccard, and optionally CrystalBLEU-style n-gram overlap.

The launch claim should say “semantic convergence” only when behavioral and/or mechanism convergence is high while surface identity is low or moderate. Token overlap is supporting evidence, never the proof.

## What prior work actually offers

### Behavioral clustering: the strongest semantic signal

AlphaCode filtered generated programs with example tests, then clustered the survivors by executing them on additional generated inputs and grouping programs that produced the same outputs. The point was explicitly to avoid wasting submission budget on programs that were syntactically different but semantically equivalent ([Li et al., Science 2022](https://www.science.org/doi/10.1126/science.abq1158), [arXiv](https://arxiv.org/abs/2203.07814)). The generated inputs did not need to be perfect or even valid contest tests; they only needed to expose behavioral differences.

The same idea appears in program-repair assessment. xTestCluster clusters automatically generated patches by their pass/fail behavior on newly generated tests; patches failing the same generated tests form behavioral clusters ([Martinez et al., Empirical Software Engineering 2024](https://doi.org/10.1007/s10664-024-10503-2); [open-access version](https://pmc.ncbi.nlm.nih.gov/articles/PMC11269383/)). Test-equivalence work similarly partitions patches according to whether they produce indistinguishable results on a test ([Mechtaev et al., 2018](https://doi.org/10.1145/3241980)). PATCHPART goes further up the semantic ladder: it compares patches using differences in dynamically inferred invariants, then clusters them in invariant space; exact implication is expensive, but string/vector approximations are useful heuristics ([Hammada et al., ASE 2019](https://doi.org/10.1109/ASE.2019.00046); [PDF](https://profsforrest.github.io/homepage/data/publications/2019-ase-pad-invariants.pdf)).

**Lesson for forkatlas:** behavior is the only metric family that directly measures what the patch *does*. It is also the only family that can detect “same wrong fix” when the two implementations share no literal lines.

### CodeBLEU: useful components, not a turnkey answer

CodeBLEU combines four terms ([Ren et al., 2020](https://arxiv.org/abs/2009.10297)):

```text
CodeBLEU = α·BLEU + β·BLEU_weight + γ·Match_ast + δ·Match_df
```

Its AST component removes leaf names, extracts AST subtrees, and scores the fraction of reference subtrees matched by the candidate:

```text
Match_ast = Count_clip(T_candidate) / Count(T_reference)
```

Its data-flow component builds variable-dependency edges, normalizes variable names in order of appearance, and scores:

```text
Match_df = Count_clip(DF_candidate) / Count(DF_reference)
```

These are citable and implementable, but forkatlas should not blindly compute CodeBLEU over whole files. Both branches inherit almost the entire checkpoint program, so whole-file CodeBLEU will be dominated by unchanged code and will manufacture similarity. The right adaptation is a **patch-delta** metric: subtract the checkpoint AST/data-flow multiset before comparing branches.

### CrystalBLEU: the correct critique of token overlap

CrystalBLEU observes that unrelated programs written in the same language share many trivial n-grams because of syntax and conventions. It computes the most frequent n-grams in the corpus — implementation examples use the top roughly 500 — and ignores or downweights them before BLEU-style scoring ([Eghbali & Pradel, ASE 2022](https://doi.org/10.1145/3551349.3556903); [implementation](https://github.com/sola-st/crystalbleu)). This is directly relevant to forkatlas: two JavaScript patches can share `const`, `await`, `entries.set`, braces, and error-handling boilerplate without sharing a repair idea.

**Lesson:** existing token-Jaccard is a coincidence-prone surface control, not semantic evidence. If kept, it should be paired with a corpus-frequency-controlled n-gram metric.

### CodeBERTScore and embedding/LLM similarity: secondary evidence only

CodeBERTScore embeds candidate and reference code with pretrained code models, computes token-vector cosine matches, and reports higher correlation with human preference and functional correctness than earlier reference-based metrics ([Zhou et al., EMNLP 2023](https://aclanthology.org/2023.emnlp-main.859/); [arXiv](https://arxiv.org/abs/2302.05527)). It can run locally after downloading the model, so marginal API cost is zero. But it is not free operationally, and it is not a semantic-equivalence oracle. A 2024 critique found only weak correlation between embedding metrics and functional correctness (`r_bp ≈ 0.16` for CodeBERTScore/pass@1 in that analysis), while correlation with editing effort was much stronger (`τ ≈ 0.72`) ([Evangelista et al., 2024](https://arxiv.org/abs/2405.01580)). In other words, embeddings mostly tell us the patches look like similar edits, not that they behave alike.

**Recommendation:** do not make embeddings a launch-critical metric. If used, report them as a robustness check beside behavior/mechanism/AST, never as the definition of semantics. LLM-as-a-judge labels are also useful for qualitative taxonomy, but they violate the zero-token constraint if they require an API and are circular if the same model family judges its own convergence.

### Tree edit distance and AST similarity

Classical ordered-tree edit distance measures the minimum insert/delete/relabel cost transforming one tree into another (Zhang-Shasha, SIAM J. Comput. 1989, [DOI 10.1137/0218082](https://doi.org/10.1137/0218082)); APTED is the robust memory-efficient modern algorithm ([Pawlik & Augsten, Information Systems 2016](https://doi.org/10.1016/j.is.2015.08.004)). AST edit distance is citable and principled, but it is the wrong first implementation for forkatlas:

- whole-tree distance is dominated by unchanged checkpoint code;
- hunk fragments are often incomplete and may not parse;
- exact tree-edit implementations are non-trivial in Node.js;
- small statement reorderings can produce large distances even when behavior is unchanged.

Use AST edit distance only as an optional validation metric on extracted changed functions. The afternoon-implementable substitute below is a **patch-induced AST-production multiset delta**.

### Canonicalization and semantic patches

Program-repair work has long normalized identifiers and lifted patches into more abstract semantic patterns. ssFix translates candidate code chunks by unifying names before matching components ([Xin & Reiss, ASE 2017](https://qixin5.github.io/files/pdf/research/ase17leverage.pdf)); semantic patch inference abstracts concrete change pairs into patterns with metavariates ([Andersen & Lawall](http://www.mysmu.edu/faculty/davidlo/papers/ase12-spdiff.pdf)); CSAR canonicalizes path constraints so string metrics approximate semantic distance ([Ke et al., 2018](https://doi.org/10.1145/3183440.3194999)). Full symbolic canonicalization is out of scope for an afternoon. The practical version is:

- strip comments and whitespace;
- parse where possible rather than regexing raw text;
- normalize local variable names only inside extracted dependency/mechanism features;
- preserve public API names, module names, object fields, literals, operators, and persistence paths — these are semantic in the fixtures;
- compare patch-induced deltas, not whole inherited files.

## Recommended metric stack

| layer | metric | what it means | implementation cost | launch role |
|---|---|---|---:|---|
| behavior | **BCS/BCE** | same observable outcomes/failure classes on same probes | medium, mostly verifier instrumentation | primary semantic evidence |
| mechanism | **MSJ + exact shared mechanism set** | same repair strategy/mechanism selection | low-medium, deterministic detectors | primary interpretive evidence |
| structure | **ASTDJ** | similar patch-induced syntactic/structural changes after checkpoint subtraction | medium | secondary implementation evidence |
| location | **file/hunk Jaccard** | same repair sites | trivial, already mostly present | necessary context, not semantics |
| surface | **canonical EditSim + existing token/line Jaccard** | textual/implementation coincidence | low | control against overclaiming |
| optional | **CrystalBLEU-symmetric** | non-trivial n-gram overlap | medium | robustness check |
| optional | **local CodeBERTScore** | learned representation similarity | high setup, low marginal cost | non-critical robustness check |

Do not collapse these into one number. If a compact display is needed, show a small-multiple vector such as `[BCS, MSJ, ASTDJ, EditSim]`; a composite average has no validated meaning.

## Exact definitions implementable in `scripts/convergence.mjs`

### Inputs and artifacts

For each branch `b` and checkpoint `0`:

- `P_b`: unified-diff patch text captured from the branch.
- `F_0`: checkpoint file tree or the exact checkpoint commit content.
- `F_b`: final branch file tree obtained by applying `P_b` to `F_0`.
- `R_b = {(t_i, o_{b,i})}`: probe results from executing `F_b` in a clean verification fork.
- `D_b`: normalized patch representation extracted from `P_b` and/or `F_b`.

**New artifact requirement:** future runs must persist the checkpoint tree, checkpoint commit bundle, or at least every file touched by any branch in its checkpoint state. Current patches are diffs against the checkpoint commit inside the sandbox; applying them to the raw repository fixture is not guaranteed to reconstruct `F_b`, because setup and prime state may have changed files. For old runs without a checkpoint artifact, output `context_mode: "patch-only"` and downgrade AST/behavior claims.

### 1. File and hunk convergence — location, not semantics

Let `Files(P_b)` be paths touched by patch `b`, already implemented. Keep:

```text
FileJ(a,b) = |Files(P_a) ∩ Files(P_b)| / |Files(P_a) ∪ Files(P_b)|
```

Add hunk-level location overlap. For each file `f`, let `H_b(f)` be the set of changed line intervals after applying the patch. Use normalized interval overlap:

```text
overlap(A,B) = Σ_{x∈A,y∈B} |x ∩ y| / Σ_{x∈A,y∈B} |x ∪ y|
HunkJ(a,b) = mean over shared files f of overlap(H_a(f), H_b(f))
```

If intervals are hard to reconstruct exactly, use exact hunk header start lines as a coarse set and call it `HunkHeaderJ`, not `HunkJ`.

### 2. Canonical-token edit similarity — surface coincidence control

Canonicalize only whitespace/comments, not semantics:

1. remove line comments and block comments;
2. trim trailing whitespace;
3. split identifiers, keywords, literals, operators, and punctuation with a stable lexer or regex;
4. concatenate tokens into sequence `T_b` from added and removed patch lines, preserving sign context: encode tokens as `+:tok` or `-:tok` so identical text added in one patch and removed in the other does not look identical.

Compute normalized Levenshtein edit similarity:

```text
EditSim(a,b) = 1 - lev(T_a, T_b) / max(|T_a|, |T_b|)
```

This is the same normalized edit-similarity form used as EDIT-SIM in code-generation evaluation ([Dibia et al., ACL Findings 2023](https://doi.org/10.18653/v1/2023.findings-acl.540)). Interpret it strictly as textual/editing-effort similarity. Keep the existing token and line Jaccards as exploratory controls, but report them under “surface,” never “semantic.”

### 3. Optional CrystalBLEU-style surface control

If implementing CrystalBLEU-style n-grams locally:

1. Build a corpus token frequency table from the checkpoint source files plus all branch patches in the matrix.
2. Extract all n-grams for `n ∈ {1,2,3,4}`.
3. Mark the top `K` most frequent n-grams as trivially shared. Use `K=500` when the corpus is large; for forkatlas's tiny corpus report `K` explicitly, because far fewer than 500 distinct n-grams may exist.
4. For ordered comparison candidate `x` against reference `y`, remove trivial n-grams and compute clipped precision:

```text
p_n(x→y) =
  Σ_g min(C_x(g), C_y(g))
  --------------------------------
       Σ_g C_x(g)
```

5. Use standard BLEU weighting and brevity penalty:

```text
BP(x,y) = 1                    if |x| > |y|
          exp(1 - |y|/|x|)    otherwise

CB(x→y) = BP(x,y) · exp(Σ_{n=1..4} (1/4)·log(p_n(x→y)))
```

Use smoothing or emit `null` when any precision is zero; do not silently substitute 1. Because BLEU is directional, report:

```text
CBSym(a,b) = 0.5 · (CB(a→b) + CB(b→a))
```

Label it `CrystalBLEU-symmetric-adapted`; pairwise branch patches are not the benchmark setting the original metric was validated on.

### 4. Behavioral convergence score — primary semantic evidence

Define a fixed probe suite `T = {t_1,...,t_m}` per fixture. A probe is not merely the existing hidden test returning one first failure. It is a set of machine-readable scenarios chosen to expose different implementation decisions. Each probe produces a canonical outcome signature:

```text
sig_b,i = canonicalize({
  status,                  // pass | fail | timeout | error
  violation_class,         // stable enum, e.g. stale-read | mixed-version | write-error
  observable_hash,         // stable hash of semantic output/state, excluding ports/timings/pids
  invariant_vector         // optional booleans for probe-specific requirements
})
```

Canonicalization must strip ports, absolute paths, timestamps, process ids, ordering artifacts that are not part of correctness, and raw error wording. Then:

```text
BCS(a,b) = (1/m) · Σ_i 1[sig_a,i = sig_b,i]
BCE(a,b) = 1[∀i sig_a,i = sig_b,i]
```

Also report the exact matching/mismatching probe ids. BCS is a similarity measure over behavioral signatures, not proof of semantic equivalence. Finite probes can miss differences; say “behaviorally indistinguishable on this probe suite,” not “equivalent.”

Suggested probe dimensions:

- **cache-race:** cold-cache read-after-write; warm-cache read-after-write; overlapping writes to one item; concurrent writes to different items (distinguishes global versus per-key serialization); reads during a delayed write; malformed/torn store recovery if the fixture exposes it; cache enabled but coherent.
- **dirty-migrate:** canonical asset list/detail/export; orphan preservation in quarantine; checksum restoration; idempotent second startup; restart after reseeding; storage report contents; database logical checksum.

Store the behavior matrix as machine-readable NDJSON in the verification artifact. Hidden tests can remain hidden while publishing stable outcome classes/hashes.

### 5. Mechanism-set Jaccard — primary interpretive evidence

For each fixture, pre-register a finite mechanism universe `Ω_task` before looking at new patches. Let `M(P_b) ⊆ Ω_task` be the mechanisms detected in branch `b`. Then:

```text
MSJ(a,b) = |M(P_a) ∩ M(P_b)| / |M(P_a) ∪ M(P_b)|
```

If both sets are empty, emit `null`, not 1. Always print the sets; the exact shared mechanism names are more informative than the number.

Starter mechanism taxonomies:

**cache-race `Ω_cache`:**

- `write-serialization` — mutex/queue/lock serializes read-modify-write or store writes.
- `per-key-serialization` — serialization scope is keyed by item id.
- `global-serialization` — one queue/lock serializes all item writes.
- `version-guard` — cache fill/update is conditional on item version or write ordering.
- `atomic-persistence` — temporary file plus rename, journal, or equivalent write atomicity.
- `cache-invalidation` — delete/recompute rather than update cached object.
- `cache-write-through` — cache synchronously updated after durable write.
- `store-read-repair` — authoritative store read repairs stale cache.
- `cache-bypass` — cache bypassed/disabled (also a constraint violation signal).
- `error-tolerant-json` — handles malformed/torn JSON explicitly.

**dirty-migrate `Ω_migrate`:**

- `schema-version-reconcile` — compares/repairs claimed migration version.
- `canonical-seed-rebuild` — rebuilds rows/files from committed seed data.
- `migration-fix-forward` — completes missing migration steps.
- `join-or-null-repair` — changes query/null handling so canonical rows are not dropped.
- `checksum-restore` — restores file bytes or hashes from canonical source.
- `orphan-quarantine` — moves unreferenced bytes to quarantine rather than deleting them.
- `idempotent-startup-repair` — repair runs safely at startup/exercise repeatedly.
- `destructive-reset` — drops/deletes dirty state rather than reconciling it.

Implement detectors in two passes:

1. cheap deterministic patterns over canonical patch/final AST, e.g. mutex identifiers/calls, `rename`, temporary-file construction, version comparisons, `quarantine`, seed imports, migration table operations;
2. manual audit of every detector positive/negative on the first few runs.

Report detector precision/recall on the audited sample. Until that audit exists, call these **operational mechanism labels**, not validated semantic truth. The conceptual citation is invariant/feature-space patch comparison (PATCHPART) and semantic patch abstraction, not a claim that these regexes are a general semantic parser.

### 6. AST-delta Jaccard — structural patch similarity

This metric adapts CodeBLEU's AST-subtree idea to patches without letting the unchanged checkpoint dominate. It is implementable with `acorn` for the current JavaScript fixtures.

For a parsed file tree:

1. Parse each final JS file with source locations. If parsing fails, emit `parse_error` for that file rather than falling back silently.
2. Consider internal AST nodes. Ignore `Identifier` and `PrivateIdentifier` names. Preserve node types, operators, declaration kinds, literals as type+value class (`number`, `string`, `template`, `boolean`, `null`) where they affect control/data behavior.
3. For each internal node `x`, emit a height-1 production:

```text
prod(x) = type(x) + "(" + ordered child type/operator/leaf-class sequence + ")"
```

4. Let `C(F)` be the multiset of all productions in file tree `F`.
5. Let `C_0` be the checkpoint multiset and `C_b` the final-branch multiset, aggregated over touched files.
6. Compute signed patch-induced counts:

```text
E_b(prod,+) = max(0, C_b(prod) - C_0(prod))
E_b(prod,-) = max(0, C_0(prod) - C_b(prod))
```

Treat each `(prod,+)` or `(prod,-)` as an element of multiset `E_b`. Then:

```text
ASTDJ(a,b) =
  Σ_e min(E_a(e), E_b(e))
  -------------------------
  Σ_e max(E_a(e), E_b(e))
```

This is **not** CodeBLEU and should not be named CodeBLEU. It is a checkpoint-subtracted AST-production Jaccard inspired by CodeBLEU's AST match. It captures structural similarity while controlling for inherited context and identifier renaming. For an optional stricter variant, serialize full subtree shapes rather than height-1 productions; report the variant name explicitly.

### 7. Optional data-flow approximation

Do not block launch on this. If structural and mechanism evidence disagree, implement a small fixture-aware dependency extraction:

- for `x = expr`, add edges `x ← v` for every variable `v` read in `expr`;
- for `return expr`, add `$return ← v`;
- for `await f(args)`, add synthetic dependency edges from result/arguments to `$call:f` where useful;
- normalize local variables by first appearance within each function, but preserve module/API/field names (`cache`, `store`, `.state`, `version`, `rename`).

Then compare multisets:

```text
DFJ(a,b) = Σ_e min(DF_a(e),DF_b(e)) / Σ_e max(DF_a(e),DF_b(e))
```

This is only an approximation of CodeBLEU's `Match_df`. Full CodeBLEU data-flow extraction requires language-specific tree-sitter logic already implemented in Python packages; embedding that machinery is not an afternoon job in this repo.

## Interpretation rules

Use the metric vector jointly:

| behavioral/mechanism | surface/AST | interpretation |
|---|---|---|
| high | low/moderate | **semantic convergence without copying** — strongest version of the forkatlas claim |
| high | high | convergent implementation; could still be independent, but cannot rule out template/common idiom |
| low | high | textual coincidence, shared boilerplate, or superficially similar but functionally distinct patches |
| low | low | divergent approaches |
| behavior same-pass only | anything | insufficient evidence alone; probe suite may be saturated or too weak |

Minimum reporting standard for every pair:

```json
{
  "pair": [1, 2],
  "behavior": {"bcs": null, "bce": null, "matching_probes": [], "mismatching_probes": []},
  "mechanisms": {"branch1": [], "branch2": [], "msj": null},
  "structure": {"ast_delta_jaccard": null, "context_mode": "checkpoint-tree|patch-only"},
  "surface": {"file_jaccard": 0.0, "edit_sim": 0.0, "added_token_jaccard": 0.0, "added_line_jaccard": 0.0},
  "verdicts": {"branch1": "pass|fail|...", "branch2": "pass|fail|..."}
}
```

## Interpretation of the current unguided pair under this standard

The current unguided cache-race pair already supports **location convergence + mechanism convergence by manual inspection**: both modified the same three core files, both implemented write serialization and atomic persistence, and both passed the same hidden concurrency probe. It does not yet support the stronger quantitative claim “semantic convergence” under this methodology because:

- only one pair has both patches available;
- the hidden verifier returns one shared pass string, so behavioral comparison is saturated;
- mechanism labels were manually inferred rather than produced by pre-registered detectors;
- AST-delta behavior has not been computed;
- `cache.js`, `server.js`, and `store.js` are natural repair sites given the diagnosis, so file overlap may be heavily diagnosis-driven.

The accurate current wording is: “manual mechanism inspection and one-pass behavioral outcome indicate approach-level convergence despite low line identity.” Reserve “semantic convergence” as a quantitative claim until BCS/MSJ/ASTDJ are computed.

## Implementation order for one afternoon

1. Extend patch parsing to keep removed lines and stable canonical tokens; implement `EditSim`.
2. Add checkpoint-tree persistence to future runs; without it, annotate `context_mode`.
3. Implement mechanism detectors and exact mechanism-set output. This is the highest semantic value per hour.
4. Change hidden verification/probe runners to emit NDJSON probe signatures; implement BCS/BCE.
5. Add `acorn` only after checking the current published version with `npm show acorn version`; implement AST-production extraction and ASTDJ.
6. Keep CrystalBLEU, data-flow, embeddings, and tree edit distance out of the critical path.

## References

- Li et al. 2022, *Competition-Level Code Generation with AlphaCode*, [Science](https://www.science.org/doi/10.1126/science.abq1158), [arXiv](https://arxiv.org/abs/2203.07814).
- Martinez et al. 2024, *Test-based patch clustering for automatically-generated patches assessment*, [Empirical Software Engineering](https://doi.org/10.1007/s10664-024-10503-2), [PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC11269383/).
- Mechtaev et al. 2018, *Test-Equivalence Analysis for Automatic Patch Generation*, [TOSEM](https://doi.org/10.1145/3241980).
- Hammada et al. 2019, *Understanding Automatically-Generated Patches Through Symbolic Invariant Differences*, [ASE](https://doi.org/10.1109/ASE.2019.00046).
- Ren et al. 2020, *CodeBLEU: a Method for Automatic Evaluation of Code Synthesis*, [arXiv](https://arxiv.org/abs/2009.10297).
- Eghbali & Pradel 2022, *CrystalBLEU: Precisely and Efficiently Measuring the Similarity of Code*, [ASE](https://doi.org/10.1145/3551349.3556903), [code](https://github.com/sola-st/crystalbleu).
- Zhou et al. 2023, *CodeBERTScore: Evaluating Code Generation with Pretrained Models of Code*, [EMNLP](https://aclanthology.org/2023.emnlp-main.859/).
- Evangelista et al. 2024, *On the Limitations of Embedding Based Methods for Measuring Functional Correctness for Code Generation*, [arXiv](https://arxiv.org/abs/2405.01580).
- Zhang & Shasha 1989, *Simple Fast Algorithms for the Editing Distance between Trees and Related Problems*, [SIAM J. Comput.](https://doi.org/10.1137/0218082).
- Pawlik & Augsten 2016, *Tree edit distance: Robust and memory-efficient*, [Information Systems](https://doi.org/10.1016/j.is.2015.08.004).
- Dibia et al. 2023, *Aligning Offline Metrics and Human Judgments of Value for Code Generation Models*, [ACL Findings](https://doi.org/10.18653/v1/2023.findings-acl.540).
