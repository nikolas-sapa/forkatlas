import { escapeHtml, formatCents, formatDurationMs, formatSeconds, formatTokens, formatUsd, percent } from "./format.js";
import { comparisonRows, branchActivationMs, branchEndMs, tokenTotal } from "./metrics.js";
import { VERDICT_LABELS } from "./schema.js";

function compareLane(branch, row) {
  const verdict = branch.verdict ?? "pending";
  const start = branchActivationMs(branch);
  const end = branchEndMs(branch);
  const left = percent(start - row.startMs, row.sharedDomainMs);
  const width = Math.max(0.7, percent(end - start, row.sharedDomainMs));
  const duration = Number.isFinite(end) && Number.isFinite(start) ? end - start : NaN;
  const winner = row.winner?.branchIndex === branch.branchIndex;
  const greenLeft = winner && Number.isFinite(row.firstVerifiedGreenMs)
    ? percent(row.firstVerifiedGreenMs - row.startMs, row.sharedDomainMs)
    : null;

  return `
    <div class="compare-lane" title="B${branch.branchIndex} · ${escapeHtml(branch.strategy)} · ${escapeHtml(VERDICT_LABELS[verdict] ?? "pending")}">
      <span class="compare-lane__label">B${branch.branchIndex}</span>
      <div class="compare-lane__track">
        <i class="compare-lane__bar compare-lane__bar--${verdict}" style="left:${left.toFixed(3)}%;width:${width.toFixed(3)}%"></i>
        ${greenLeft !== null ? `<i class="green-marker" style="left:${greenLeft.toFixed(3)}%"></i>` : ""}
      </div>
      <span class="compare-lane__time">${formatDurationMs(duration)}</span>
    </div>`;
}

function compareCard(row) {
  const run = row.run;
  const firstGreen = Number.isFinite(row.wallClockToFirstGreenMs) ? formatDurationMs(row.wallClockToFirstGreenMs) : "no green";
  const badges = [
    row.isFastest ? '<span class="compare-badge">fastest green</span>' : "",
    row.isCheapest ? '<span class="compare-badge compare-badge--accent">lowest VM cost</span>' : "",
    row.isLowestTokens ? '<span class="compare-badge compare-badge--accent">fewest tokens</span>' : "",
  ].join("");
  const winnerCopy = row.winner
    ? `Winner: <strong>B${row.winner.branchIndex} · ${escapeHtml(row.winner.strategy)}</strong>`
    : "No branch reached a verified pass.";

  return `
    <article class="compare-card ${row.isFastest ? "is-fastest" : ""}">
      <div class="compare-card__header">
        <div class="branch-factor">N=${run.branchFactor}<small> rep ${run.rep}</small></div>
        <div class="compare-badges">${badges}</div>
      </div>
      <div class="compare-primary">
        <span>first verified green</span>
        <strong class="${row.winner ? "" : "no-green"}">${escapeHtml(firstGreen)}</strong>
      </div>
      <div class="compare-lanes" aria-label="Branch timelines for N=${run.branchFactor}">
        ${row.branches.map((branch) => compareLane(branch, row)).join("")}
      </div>
      <div class="compare-metrics">
        <div class="compare-metric"><span>passes</span><strong>${row.passCount}/${run.branchFactor}</strong></div>
        <div class="compare-metric"><span>VM spend</span><strong>${formatUsd(row.totalVmCostUsd)}</strong></div>
        <div class="compare-metric"><span>aggregate VM</span><strong>${formatSeconds(row.totalVmSeconds)}</strong></div>
        <div class="compare-metric"><span>tokens</span><strong>${formatTokens(row.totalTokens)}</strong></div>
      </div>
      <div class="convergence-panel" data-run-id="${escapeHtml(run.runId)}" hidden></div>
      <p class="compare-winner-copy">${winnerCopy}</p>
    </article>`;
}

function comparisonTable(rows) {
  const body = rows.map((row) => `
    <tr>
      <td>${escapeHtml(row.run.runId)}</td>
      <td>N=${row.run.branchFactor}</td>
      <td>${row.passCount}/${row.run.branchFactor}</td>
      <td>${Number.isFinite(row.wallClockToFirstGreenMs) ? formatDurationMs(row.wallClockToFirstGreenMs) : "—"}</td>
      <td>${formatUsd(row.totalVmCostUsd)}</td>
      <td>${formatCents(row.costPerVerifiedGreenUsd)}</td>
      <td>${formatTokens(row.totalTokens)}</td>
      <td>${formatSeconds(row.totalVmSeconds)}</td>
    </tr>`).join("");

  return `
    <div class="comparison-table-wrap">
      <table class="comparison-table">
        <thead>
          <tr><th>run</th><th>factor</th><th>passes</th><th>first green</th><th>VM spend</th><th>cost / green</th><th>tokens</th><th>aggregate VM</th></tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
    </div>`;
}

export function renderComparison(container, runs) {
  if (!runs.length) {
    container.innerHTML = `
      <div class="empty-state">
        <p class="eyebrow">Comparison mode</p>
        <h1>Select at least one run.</h1>
        <p class="empty-state__message">Choose runs in the strip above, ideally the same task and arm at branch factors 1, 2, and 4.</p>
      </div>`;
    return;
  }

  const rows = comparisonRows(runs);
  const first = rows[0]?.run;
  const sameTask = rows.every((row) => row.run.task === first.task);
  const sameArm = rows.every((row) => row.run.arm === first.arm);
  const warning = !sameTask ? `
    <div class="compare-warning">Selected runs do not share the same task. This view still renders, but it is not a controlled comparison.</div>`
    : !sameArm ? `
    <div class="compare-warning compare-warning--neutral">Cross-arm comparison on ${first.task} — this is the arm-effect reading, not a branch-factor control.</div>`
    : "";
  const sampleCopy = runs.some((run) => run.sample === true) ? " Fabricated sample data is watermarked and must not be cited as a result." : "";
  const longest = Math.max(...rows.map((row) => row.durationMs));

  container.innerHTML = `
    <div class="compare-hero">
      <div>
        <p class="eyebrow">Counterfactual branch study</p>
        <h1>Does parallelism buy time, or only correlated failure?</h1>
      </div>
      <p>${escapeHtml(first.task)} · ${escapeHtml(first.arm)} arm · timelines aligned at run t+0. X axis spans ${formatDurationMs(longest)}.${escapeHtml(sampleCopy)}</p>
    </div>
    ${warning}
    <div class="compare-grid" style="--compare-count:${Math.min(rows.length, 4)}">
      ${rows.map(compareCard).join("")}
    </div>
    ${comparisonTable(rows)}`;
  injectConvergence(container);
}

async function injectConvergence(container) {
  const panels = [...container.querySelectorAll(".convergence-panel[data-run-id]")];
  if (!panels.length) return;
  let data = null;
  for (const candidate of ["../data/runs/convergence.json", "./data/runs/convergence.json", "/data/runs/convergence.json"]) {
    try {
      const r = await fetch(candidate, { cache: "no-store" });
      if (r.ok) { data = await r.json(); break; }
    } catch { /* try next */ }
  }
  if (!data?.pairs) return;
  for (const panel of panels) {
    const pair = data.pairs.find((p) => p.runId === panel.dataset.runId);
    if (!pair || pair.msj == null) continue;
    const shared = pair.mechanisms1.filter((m) => pair.mechanisms2.includes(m));
    const chips = [...new Set([...pair.mechanisms1, ...pair.mechanisms2])].map((m) => {
      const both = shared.includes(m);
      return `<span class="mech-chip ${both ? "mech-chip--shared" : ""}" title="${both ? "both branches" : "one branch only"}">${escapeHtml(m)}</span>`;
    }).join("");
    panel.innerHTML = `
      <div class="convergence-head">
        <span class="k">convergence telemetry</span>
        <span class="msj" title="mechanism-set jaccard — share of pre-registered repair mechanisms present in both patches">MSJ ${pair.msj.toFixed(2)}</span>
      </div>
      <div class="convergence-gauges">
        ${[["mechanism", pair.msj], ["files", pair.fileJaccard], ["tokens", pair.tokenJaccard], ["lines", pair.lineJaccard]].map(([label, v]) => `
        <div class="cv-gauge" title="${label}-level overlap">
          <span class="cv-label">${label}</span>
          <div class="cv-track"><i style="width:${(v * 100).toFixed(1)}%"></i></div>
          <span class="cv-val">${v.toFixed(2)}</span>
        </div>`).join("")}
      </div>
      <div class="mech-chips">${chips}</div>
      <div class="convergence-read">${pair.msj >= 0.5 && pair.lineJaccard < 0.2 ? "same repair, independently written — semantic convergence" : pair.msj >= 0.5 ? "mechanism convergence with implementation overlap" : "divergent mechanism selection"}</div>`;
    panel.hidden = false;
  }
}
