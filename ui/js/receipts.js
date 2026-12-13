import {
  escapeHtml,
  formatCents,
  formatDateTime,
  formatDurationMs,
  formatInteger,
  formatSeconds,
  formatSignedDuration,
  formatSignedTokens,
  formatSignedUsd,
  formatTokens,
  formatUsd,
} from "./format.js";
import { branchEndMs, branchStartMs, tokenTotal } from "./metrics.js";
import { VERDICT_LABELS } from "./schema.js";
import { verdictIcon } from "./icons.js";

function signedClass(value) {
  if (!Number.isFinite(value) || value === 0) return "";
  return value < 0 ? "better" : "worse";
}

function receiptRow(branch, analysis) {
  const verdict = branch.verdict ?? "pending";
  const isWinner = analysis.winner?.branchIndex === branch.branchIndex;
  const end = branchEndMs(branch);
  const finishOffset = Number.isFinite(end) ? end - analysis.startMs : NaN;
  return `
    <tr class="${isWinner ? "is-winner" : ""}">
      <td>B${branch.branchIndex}</td>
      <td><i class="verdict-dot verdict-dot--${verdict}"></i>${escapeHtml(VERDICT_LABELS[verdict] ?? "pending")}</td>
      <td>${formatDurationMs(finishOffset)}</td>
      <td>${formatSeconds(branch.vmSeconds)}</td>
      <td>${formatCents(branch.vmCostUsd)}</td>
      <td>${formatTokens(tokenTotal(branch.tokens))}</td>
    </tr>`;
}

function baselineHtml(run, analysis, baselineAnalysis) {
  if (run.branchFactor === 1) {
    return `
      <div class="baseline-box">
        <h3>Baseline arm</h3>
        <div class="baseline-lines"><div class="baseline-line"><span>status</span><strong>this run is N=1</strong></div></div>
      </div>`;
  }
  if (!baselineAnalysis) {
    return `
      <div class="baseline-box">
        <h3>Baseline comparison</h3>
        <div class="baseline-lines"><div class="baseline-line"><span>matching N=1</span><strong>not loaded</strong></div></div>
      </div>`;
  }

  const timeDelta = Number.isFinite(analysis.wallClockToFirstGreenMs) && Number.isFinite(baselineAnalysis.wallClockToFirstGreenMs)
    ? analysis.wallClockToFirstGreenMs - baselineAnalysis.wallClockToFirstGreenMs
    : NaN;
  const costDelta = Number.isFinite(analysis.totalVmCostUsd) && Number.isFinite(baselineAnalysis.totalVmCostUsd)
    ? analysis.totalVmCostUsd - baselineAnalysis.totalVmCostUsd
    : NaN;
  const tokenDelta = Number.isFinite(analysis.totalTokens) && Number.isFinite(baselineAnalysis.totalTokens)
    ? analysis.totalTokens - baselineAnalysis.totalTokens
    : NaN;

  return `
    <div class="baseline-box">
      <h3>vs N=1 baseline <span class="mono">${escapeHtml(baselineAnalysis.run.runId)}</span></h3>
      <div class="baseline-lines">
        <div class="baseline-line"><span>first green</span><strong class="${signedClass(timeDelta)}">${formatSignedDuration(timeDelta)}</strong></div>
        <div class="baseline-line"><span>VM spend</span><strong class="${signedClass(costDelta)}">${formatSignedUsd(costDelta)}</strong></div>
        <div class="baseline-line"><span>tokens</span><strong class="${signedClass(tokenDelta)}">${formatSignedTokens(tokenDelta)}</strong></div>
      </div>
    </div>`;
}

export function renderReceipts(container, run, analysis, baselineAnalysis) {
  const firstGreen = Number.isFinite(analysis.wallClockToFirstGreenMs)
    ? formatDurationMs(analysis.wallClockToFirstGreenMs)
    : "no green";
  const schemaWarnings = run._validationErrors?.length
    ? `<div class="schema-warning"><strong>Schema warnings:</strong> ${run._validationErrors.slice(0, 4).map(escapeHtml).join("; ")}${run._validationErrors.length > 4 ? `; +${run._validationErrors.length - 4} more` : ""}</div>`
    : "";

  container.innerHTML = `
    <div class="receipt-hero">
      <span>first verified green</span>
      <strong>${escapeHtml(firstGreen)}</strong>
    </div>
    <div class="receipt-grid">
      <div class="receipt-stat"><span>aggregate VM time</span><strong>${formatSeconds(analysis.totalVmSeconds)}</strong></div>
      <div class="receipt-stat"><span>VM spend</span><strong>${formatUsd(analysis.totalVmCostUsd)}</strong></div>
      <div class="receipt-stat"><span>total tokens</span><strong>${formatTokens(analysis.totalTokens)}</strong></div>
      <div class="receipt-stat"><span>cost / green</span><strong>${formatUsd(analysis.costPerVerifiedGreenUsd)}</strong></div>
    </div>
    <div class="receipt-table-wrap">
      <table class="receipt-table">
        <thead><tr><th>branch</th><th>verdict</th><th>finish</th><th>VM</th><th>cost</th><th>tokens</th></tr></thead>
        <tbody>${analysis.branches.map((branch) => receiptRow(branch, analysis)).join("")}</tbody>
      </table>
    </div>
    ${baselineHtml(run, analysis, baselineAnalysis)}
    ${schemaWarnings}`;
}

function detailItem(label, value, options = {}) {
  const display = value === undefined || value === null || value === "" ? "—" : String(value);
  return `<div class="detail-item"><span>${escapeHtml(label)}</span><${options.code ? "code" : "strong"} title="${escapeHtml(display)}">${escapeHtml(display)}</${options.code ? "code" : "strong"}></div>`;
}

function eventTimeMs(event) {
  if (Number.isFinite(event.timeMs)) return event.timeMs;
  if (Number.isFinite(event.timestampMs)) return event.timestampMs;
  if (Number.isFinite(event.ms)) return event.ms;
  if (typeof event.timestamp === "string") return Date.parse(event.timestamp);
  if (typeof event.time === "string") return Date.parse(event.time);
  return NaN;
}

function eventLabel(event) {
  return event.type ?? event.kind ?? event.event ?? event.name ?? event.message ?? "event";
}

function rawEventsHtml(branch, analysis) {
  const events = Array.isArray(branch._events) ? branch._events : [];
  if (!events.length) {
    return `<p class="detail-copy">No raw NDJSON events loaded${branch.eventsPath ? ` from ${escapeHtml(branch.eventsPath)}` : ""}.</p>`;
  }
  const rows = events.slice(0, 30).map((event) => {
    const time = eventTimeMs(event);
    const offset = Number.isFinite(time) ? formatDurationMs(time - analysis.startMs) : "—";
    return `<li><strong>${escapeHtml(eventLabel(event))}</strong><span>${escapeHtml(offset)}</span></li>`;
  }).join("");
  return `<ul class="event-list">${rows}</ul>${events.length > 30 ? `<p class="detail-copy">Showing first 30 of ${events.length} events.</p>` : ""}`;
}

export function renderBranchDetail(branch, run, analysis) {
  const verdict = branch.verdict ?? "pending";
  const start = branchStartMs(branch);
  const end = branchEndMs(branch);
  const duration = Number.isFinite(start) && Number.isFinite(end) ? end - start : NaN;
  const tokens = branch.tokens ?? {};
  const timestamps = branch.timestamps ?? {};
  const timingRows = Object.entries({
    created: timestamps.createdMs,
    ready: timestamps.readyMs,
    forkStart: timestamps.forkStartMs,
    forkReady: timestamps.forkReadyMs,
    promptStart: timestamps.promptStartMs,
    promptEnd: timestamps.promptEndMs,
    verifyStart: timestamps.verifyStartMs,
    verifyEnd: timestamps.verifyEndMs,
  }).filter(([, value]) => Number.isFinite(value)).map(([label, value]) => (
    `<li><strong>${escapeHtml(label)}</strong><span>${escapeHtml(formatDurationMs(value - analysis.startMs))}</span></li>`
  )).join("");

  const patchText = branch.patchStat?.patchText ?? "";
  const patchPreview = patchText.length > 12000 ? `${patchText.slice(0, 12000)}\n… truncated in UI …` : patchText;

  return `
    <div class="detail-section">
      <span class="verdict-pill verdict-pill--${verdict}">${verdictIcon(branch.verdict)}${escapeHtml(VERDICT_LABELS[verdict] ?? "pending")}</span>
      <p class="detail-copy" style="margin-top:.75rem">${escapeHtml(branch.verifyDetail || branch.error || "No verification detail recorded.")}</p>
    </div>

    <div class="detail-section">
      <h3>Identity</h3>
      <div class="detail-grid">
        ${detailItem("strategy", branch.strategy)}
        ${detailItem("machine", branch.machineType)}
        ${detailItem("sandbox", branch.sandboxId, { code: true })}
        ${detailItem("conversation", branch.conversationId, { code: true })}
        ${detailItem("branch wall time", formatDurationMs(duration))}
        ${detailItem("initial hash", branch.initialHashMatch === undefined ? "unknown" : branch.initialHashMatch ? "match" : "mismatch")}
      </div>
    </div>

    <div class="detail-section">
      <h3>Cost and tokens</h3>
      <div class="detail-grid">
        ${detailItem("VM seconds", formatSeconds(branch.vmSeconds))}
        ${detailItem("VM cost", formatUsd(branch.vmCostUsd))}
        ${detailItem("input tokens", formatInteger(tokens.input))}
        ${detailItem("output tokens", formatInteger(tokens.output))}
        ${detailItem("cache read", formatInteger(tokens.cacheRead))}
        ${detailItem("cache write", formatInteger(tokens.cacheWrite))}
      </div>
    </div>

    <div class="detail-section">
      <h3>Timeline offsets</h3>
      <ul class="event-list">${timingRows || "<li><strong>none</strong><span>—</span></li>"}</ul>
    </div>

    <div class="detail-section">
      <h3>Patch statistics</h3>
      <div class="detail-grid">
        ${detailItem("files", formatInteger(branch.patchStat?.files))}
        ${detailItem("insertions", formatInteger(branch.patchStat?.insertions))}
        ${detailItem("deletions", formatInteger(branch.patchStat?.deletions))}
      </div>
      ${patchText ? `<details class="patch-details"><summary>Patch text</summary><pre>${escapeHtml(patchPreview)}</pre></details>` : ""}
    </div>

    <div class="detail-section">
      <h3>Raw events</h3>
      ${rawEventsHtml(branch, analysis)}
    </div>

    <div class="detail-section">
      <h3>Provenance</h3>
      <div class="detail-grid">
        ${detailItem("run started", formatDateTime(run.startedAt))}
        ${detailItem("events path", branch.eventsPath, { code: true })}
      </div>
    </div>`;
}
