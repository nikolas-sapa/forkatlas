// Builds ui/matrix.html — the mechanism matrix as a phosphor instrument.
// Rows: every cache-race branch with a captured patch. Columns: pre-registered mechanisms.
// Data: deterministic detectors from scripts/convergence.mjs logic, plus verdicts from manifests.
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const TAX = {
  "write-serialization": /mutex|lock|semaphore|serializ|\.queue\(|chain|promiseQueue/i,
  "version-guard": /writeVersions|versionOf|canUseSnapshot|highWater|\bversion\s*<|if\s*\(version/i,
  "atomic-persistence": /\.tmp|tmpFile|temp.*rename|rename\s*\(|renameSync|atomic/i,
  "cache-invalidation": /invalidate|entries\.delete|cache\.delete/i,
  "cache-write-through": /writeThrough|write-through|cache\.set\s*\(/i,
  "error-tolerant-json": /catch\s*[({][^)}]*json|JSON\.parse[\s\S]{0,80}catch|malformed|torn/i,
};
const mechs = Object.keys(TAX);

// Curated branch rows — arm labels corrected per offline metadata (see findings.md).
const ROWS = [
  { run: "fk-devin-mxmw28i2", branch: 1, label: "diverse · minimal-patch", arm: "guided" },
  { run: "fk-devin-mxn10v7j", branch: 1, label: "unguided · r1 b1", arm: "unguided" },
  { run: "fk-devin-mxn10v7j", branch: 2, label: "unguided · r1 b2", arm: "unguided" },
  { run: "fk-devin-mxn6234t", branch: 1, label: "unguided · r2 b1", arm: "unguided" },
  { run: "fk-devin-mxn6234t", branch: 2, label: "unguided · r2 b2", arm: "unguided" },
  { run: "fk-devin-mxnc5xy2", branch: 1, label: "E1 · minimal-patch", arm: "guided" },
  { run: "fk-devin-mxnc5xy2", branch: 2, label: "E1 · unguided", arm: "unguided" },
];

const rows = [];
for (const r of ROWS) {
  const pp = join("data/runs", r.run, "patches", `branch-${r.branch}.patch`);
  if (!existsSync(pp)) continue;
  const text = readFileSync(pp, "utf8");
  const hits = mechs.map((m) => TAX[m].test(text));
  let verdict = null;
  try {
    const m = JSON.parse(readFileSync(join("data/runs", r.run, "manifest.json"), "utf8"));
    verdict = m.branches?.find((b) => b.branchIndex === r.branch)?.verdict ?? null;
  } catch {}
  rows.push({ ...r, hits, verdict });
}

const cells = rows
  .map((r) => {
    const tds = r.hits
      .map((h) => `<td class="${h ? "hit" : "miss"}">${h ? "&#9632;" : "&#183;"}</td>`)
      .join("");
    const v = r.verdict === "pass" ? '<span class="vp pass">[&#10003; PASS]</span>' : r.verdict === "fail" ? '<span class="vp fail">[&#10007; FAIL]</span>' : '<span class="vp">[? unverified]</span>';
    return `<tr><td class="lbl">${r.label}</td>${tds}<td class="vd">${v}</td></tr>`;
  })
  .join("\n");

const head = mechs.map((m) => `<th><span>${m}</span></th>`).join("");

const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>forkatlas — mechanism matrix</title>
<link rel="stylesheet" href="styles.css">
<link href="https://fonts.googleapis.com/css2?family=Funnel+Display:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&family=Inter:wght@400;500&display=swap" rel="stylesheet">
<style>
body { padding: 40px 44px; font-family: var(--font-mono); position: relative; }

.mtx-title { font-size: 10.5px; letter-spacing: 0.22em; color: var(--dim); text-transform: uppercase; margin-bottom: 4px; display: flex; align-items: baseline; white-space: nowrap; overflow: hidden; max-width: 62%; }
.mtx-title::after { content: " ─┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈"; color: var(--wash-3); flex: 1; overflow: hidden; letter-spacing: -0.05em; }

.mtx-headrow { display: flex; align-items: flex-start; justify-content: space-between; gap: 20px; }
.mtx-compass { width: 74px; height: 74px; flex-shrink: 0; }
.mtx-title::before { content: "// "; color: var(--blue-bright); }
h1 { font-family: var(--font-display); font-size: 24px; font-weight: 500; color: var(--ink); margin: 0 0 6px; }
.mtx-sub { font-size: 12px; color: var(--dim); margin-bottom: 22px; max-width: 720px; line-height: 1.6; }
table.mtx { border-collapse: collapse; border: 1px solid var(--line); }
table.mtx th { border: 1px solid var(--line); padding: 8px 4px 4px; vertical-align: bottom; height: 120px; }
table.mtx th span { writing-mode: vertical-rl; transform: rotate(180deg); font-size: 9.5px; letter-spacing: 0.12em; color: var(--dim); font-weight: 400; text-transform: uppercase; }
table.mtx td { border: 1px solid var(--line); text-align: center; padding: 10px 11px; font-size: 14px; }
td.lbl { text-align: left; font-size: 11.5px; padding-left: 12px !important; color: var(--ink); white-space: nowrap; letter-spacing: 0.04em; }
td.hit { color: var(--success); background-image: var(--dither-pass); text-shadow: 0 0 8px currentColor; }
td.miss { color: var(--line); }
td.vd { white-space: nowrap; font-size: 11px; }
.vp.pass { color: var(--success); }
.vp.fail { color: var(--error); }
.vp { color: var(--dim); }
.mtx-note { margin-top: 18px; font-size: 11.5px; color: var(--dim); max-width: 760px; line-height: 1.7; border-left: 2px solid var(--ocean); padding-left: 14px; }
.mtx-note b { color: var(--ink); font-weight: 500; }
.mtx-key { margin-top: 14px; font-size: 10.5px; color: var(--dim); letter-spacing: 0.06em; }
</style></head><body>
<div class="crt"></div>
<div class="mtx-headrow">
  <div class="mtx-title">mechanism convergence matrix</div>
  <svg class="mtx-compass" viewBox="0 0 92 92" aria-hidden="true">
    <circle cx="46" cy="46" r="44" fill="none" stroke="#c2c9e6" stroke-dasharray="3 4"/>
    <text x="46" y="14" text-anchor="middle" font-size="10" fill="#8891b8" font-family="IBM Plex Mono, monospace">N</text>
    <text x="46" y="86" text-anchor="middle" font-size="10" fill="#8891b8" font-family="IBM Plex Mono, monospace">S</text>
    <text x="10" y="50" text-anchor="middle" font-size="10" fill="#8891b8" font-family="IBM Plex Mono, monospace">W</text>
    <text x="82" y="50" text-anchor="middle" font-size="10" fill="#8891b8" font-family="IBM Plex Mono, monospace">E</text>
    <path d="M46 22v48M22 46h48" stroke="#e0e3f2"/>
    <path d="M46 30 50 46 46 62 42 46Z" fill="#263fa9" opacity="0.85"/>
  </svg>
</div>
<h1>&#9632; = mechanism present in branch patch</h1>
<div class="mtx-sub">cache-race fixture, all verified cells. Detectors are deterministic regex over patch text per docs/convergence-methodology.md (operational labels, pre-registration audit pending). Verdicts from clean-fork hidden verification.</div>
<table class="mtx">
<tr><th></th>${head}<th><span>hidden verdict</span></th></tr>
${cells}
</table>
<div class="mtx-note">
<b>Reading:</b> version-guard — the mechanism the shared diagnosis prescribes verbatim — is present in <b>every branch</b>. atomic-persistence — the undiagnosed failure mode — is present in 3/7, and those three are the only branches whose hidden-verification passes are mechanistically explained; the rest are stochastic. Instructions did not determine who found it. The search space is bounded by the diagnosis, not the strategy text.
</div>
<div class="mtx-key">VERDICT KEY: pass/fail from single-run hidden verification (pre 3-rep upgrade) — treat non-atomic rows as noise-dominated &nbsp;·&nbsp; generated ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC by scripts/build-matrix.mjs</div>
</body></html>`;

writeFileSync("ui/matrix.html", html);
console.log("ui/matrix.html written —", rows.length, "rows x", mechs.length, "mechanisms");
