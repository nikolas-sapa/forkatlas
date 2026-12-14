import { escapeHtml, formatDurationMs, formatCents, formatTokens, percent, shortSha } from "./format.js";
import { branchActivationMs, branchEndMs, maxCostAcrossBranches, tokenTotal } from "./metrics.js";
import { VERDICT_LABELS } from "./schema.js";
import { crownIcon, verdictIcon } from "./icons.js";

const SVG_NS = "http://www.w3.org/2000/svg";

function finite(value) {
  return Number.isFinite(value);
}

function phaseSegments(branch) {
  const t = branch.timestamps ?? {};
  const phases = [];
  const add = (kind, startMs, endMs) => {
    if (finite(startMs) && finite(endMs) && endMs > startMs) phases.push({ kind, startMs, endMs });
  };
  add("spawn", t.createdMs, t.readyMs);
  add("fork", t.forkStartMs, t.forkReadyMs);
  add("agent", t.promptStartMs, t.promptEndMs);
  add("verify", t.verifyStartMs, t.verifyEndMs);
  return phases;
}

function verdictName(branch) {
  return branch.verdict ?? "pending";
}

function verdictLabel(branch) {
  return VERDICT_LABELS[branch.verdict] ?? "pending";
}

function segmentClass(segment, branch) {
  if (segment.kind !== "verify") return `timeline-segment--${segment.kind}`;
  return `timeline-segment--verify timeline-segment--verify-${verdictName(branch)}`;
}

function compactPatch(branch) {
  if (!branch.patchStat) return "no patch stat";
  const stat = branch.patchStat;
  return `${stat.files} ${stat.files === 1 ? "file" : "files"} · +${stat.insertions} / −${stat.deletions}`;
}

export function renderLegend(container) {
  const items = [
    ["pass", "pass"],
    ["fail", "fail"],
    ["timeout", "timeout"],
    ["rejected", "rejected"],
  ];
  container.innerHTML = items.map(([className, label]) => `
    <span class="legend__item"><i class="legend__swatch legend__swatch--${className}"></i>${label}</span>
  `).join("");
}

export class BranchTree {
  constructor(container, run, analysis, options = {}) {
    this.container = container;
    this.run = run;
    this.analysis = analysis;
    this.onSelect = options.onSelect ?? (() => {});
    this.records = [];
    this.connectorByIndex = new Map();
    this.render();
    requestAnimationFrame(() => {
      this.layoutConnectors();
      this.update(this.currentMs ?? analysis.endMs);
    });
  }

  render() {
    const run = this.run;
    const analysis = this.analysis;
    const maxCost = maxCostAcrossBranches(analysis);
    const domainMs = Math.max(1, analysis.endMs - analysis.startMs);

    const branchCards = analysis.branches.map((branch) => {
      const segments = phaseSegments(branch);
      const isWinner = analysis.winner?.branchIndex === branch.branchIndex;
      const verdict = verdictName(branch);
      const costWidth = maxCost > 0 && finite(branch.vmCostUsd) ? percent(branch.vmCostUsd, maxCost) : 0;
      const tokens = tokenTotal(branch.tokens);
      const segmentHtml = segments.map((segment) => {
        const left = percent(segment.startMs - analysis.startMs, domainMs);
        const width = Math.max(0.45, percent(segment.endMs - segment.startMs, domainMs));
        return `<i class="timeline-segment ${segmentClass(segment, branch)}"
          data-start="${segment.startMs}" data-end="${segment.endMs}"
          style="left:${left.toFixed(3)}%;width:${width.toFixed(3)}%"
          title="${escapeHtml(segment.kind)}"></i>`;
      }).join("");

      return `
        <article class="branch-card ${isWinner ? "is-winner" : ""}" data-branch-index="${branch.branchIndex}" tabindex="0" role="button" aria-label="Open branch ${branch.branchIndex} receipt">
          <span class="branch-port" aria-hidden="true"></span>
          <div class="branch-card__main">
            <div class="branch-card__topline">
              <span class="branch-index">B${branch.branchIndex}</span>
              <h3 title="${escapeHtml(branch.strategy)}">${escapeHtml(branch.strategy)}</h3>
              <span class="branch-state">queued</span>
            </div>
            <div class="branch-card__meta">
              <span>${escapeHtml(branch.machineType)}</span>
              <span>${escapeHtml(compactPatch(branch))}</span>
              <span>${branch.initialHashMatch === undefined ? "hash unknown" : branch.initialHashMatch ? "hash matched" : "hash mismatch"}</span>
            </div>
            <div class="branch-timeline" aria-hidden="true">${segmentHtml}</div>
            <div class="branch-costs">
              <div class="cost-stat">
                <span>VM cost</span>
                <strong>${formatCents(branch.vmCostUsd)}</strong>
                <div class="cost-meter"><i style="width:${costWidth.toFixed(2)}%"></i></div>
              </div>
              <div class="cost-stat">
                <span>Tokens</span>
                <strong>${formatTokens(tokens)}</strong>
                <div class="cost-meter"><i style="width:${percent(tokens, Math.max(...analysis.branches.map((item) => tokenTotal(item.tokens)).filter(finite), 1)).toFixed(2)}%"></i></div>
              </div>
              <div class="cost-stat">
                <span>VM time</span>
                <strong>${formatDurationMs((branch.vmSeconds ?? NaN) * 1000)}</strong>
                <div class="cost-meter"><i style="width:${percent(branch.vmSeconds, Math.max(...analysis.branches.map((item) => item.vmSeconds).filter(finite), 1)).toFixed(2)}%"></i></div>
              </div>
            </div>
          </div>
          <div class="branch-card__verdict">
            <span class="verdict-pill verdict-pill--${verdict}">${verdictIcon(branch.verdict)}${escapeHtml(verdictLabel(branch))}</span>
            ${branch.verifyDetail ? `<span class="verify-stamp" title="hidden verification detail">${escapeHtml(String(branch.verifyDetail).slice(0, 110))}</span>` : ""}
            ${isWinner ? `<span class="winner-tag">${crownIcon()}winner</span>` : `<span class="winner-tag" aria-hidden="true" style="visibility:hidden">winner</span>`}
          </div>
        </article>`;
    }).join("");

    this.container.innerHTML = `
      <div class="tree-canvas">
        <span class="sounding" style="left:31%;top:18%">12.4</span>
        <span class="sounding" style="left:27%;top:52%">9.7</span>
        <span class="sounding" style="left:33%;top:81%">14.1</span>
        <span class="sounding" style="left:24%;top:33%">8.2</span>
        <svg class="connector-layer" aria-hidden="true"></svg>
        <div class="root-column">
          <article class="root-node">
            <span class="root-port" aria-hidden="true"></span>
            <div class="root-node__status">primed source snapshot</div>
            <h3>${escapeHtml(run.task)}</h3>
            <p class="root-node__check">failing check: <code>check.sh</code> reproduced before fork</p>
            <div class="root-facts">
              <div class="root-fact"><span>arm</span><strong>${escapeHtml(run.arm)}</strong></div>
              <div class="root-fact"><span>factor</span><strong>N=${run.branchFactor}</strong></div>
              <div class="root-fact"><span>fixture</span><strong>${escapeHtml(run.fixtureVersion)}</strong></div>
              <div class="root-fact"><span>harness</span><strong>${escapeHtml(run.harness)}</strong></div>
              <div class="root-fact"><span>sha</span><strong>${escapeHtml(shortSha(run.forkatlasGitSha))}</strong></div>
            </div>
          </article>
        </div>
        <div class="branches-column">${branchCards}</div>
      </div>`;

    this.canvas = this.container.querySelector(".tree-canvas");
    this.svg = this.container.querySelector(".connector-layer");
    this.rootPort = this.container.querySelector(".root-port");
    this.records = [...this.container.querySelectorAll(".branch-card")].map((element) => {
      const branchIndex = Number(element.dataset.branchIndex);
      const branch = analysis.branches.find((item) => item.branchIndex === branchIndex);
      const record = {
        element,
        branch,
        active: null,
        connectorActive: null,
        activationMs: branchActivationMs(branch),
        endMs: branchEndMs(branch),
        stateElement: element.querySelector(".branch-state"),
        segments: [...element.querySelectorAll(".timeline-segment")].map((segment) => ({
          element: segment,
          startMs: Number(segment.dataset.start),
          endMs: Number(segment.dataset.end),
        })),
      };
      const open = () => this.onSelect(branch);
      element.addEventListener("click", open);
      element.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          open();
        }
      });
      return record;
    });
  }

  layoutConnectors() {
    if (!this.canvas || !this.svg || !this.rootPort) return;
    const canvasRect = this.canvas.getBoundingClientRect();
    const width = Math.max(this.canvas.scrollWidth, Math.ceil(canvasRect.width));
    const height = Math.max(this.canvas.scrollHeight, Math.ceil(canvasRect.height));
    this.svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    this.svg.setAttribute("width", String(width));
    this.svg.setAttribute("height", String(height));
    this.svg.innerHTML = "";
    this.connectorByIndex.clear();

    const rootRect = this.rootPort.getBoundingClientRect();
    const x1 = rootRect.left + rootRect.width / 2 - canvasRect.left;
    const y1 = rootRect.top + rootRect.height / 2 - canvasRect.top;

    for (const record of this.records) {
      const port = record.element.querySelector(".branch-port");
      if (!port) continue;
      const targetRect = port.getBoundingClientRect();
      const x2 = targetRect.left + targetRect.width / 2 - canvasRect.left;
      const y2 = targetRect.top + targetRect.height / 2 - canvasRect.top;
      const distance = Math.max(72, x2 - x1);
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("class", "connector-path");
      path.setAttribute("d", `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + distance * 0.48).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - distance * 0.48).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`);
      if (this.analysis.winner?.branchIndex === record.branch.branchIndex) path.classList.add("is-winner");
      const alreadyActive = record.active === true;
      path.classList.toggle("is-active", alreadyActive);
      record.connectorActive = alreadyActive;
      this.svg.append(path);
      this.connectorByIndex.set(record.branch.branchIndex, path);
    }
  }

  setConnectorState(record, active) {
    if (record.connectorActive === active) return;
    record.connectorActive = active;
    const path = this.connectorByIndex.get(record.branch.branchIndex);
    if (!path) return;
    const length = path.getTotalLength();
    path.style.strokeDasharray = String(length);
    path.style.strokeDashoffset = active ? "0" : String(length);
    path.classList.toggle("is-active", active);
    if (active) {
      path.style.strokeDashoffset = String(length);
      requestAnimationFrame(() => {
        path.style.transition = "stroke-dashoffset 720ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 220ms ease";
        path.style.strokeDashoffset = "0";
      });
    } else {
      path.style.transition = "none";
      path.style.strokeDashoffset = String(length);
    }
  }

  select(branchIndex) {
    for (const record of this.records) {
      record.element.classList.toggle("is-selected", record.branch.branchIndex === branchIndex);
    }
  }

  update(currentMs) {
    this.currentMs = currentMs;
    const domainMs = Math.max(1, this.analysis.endMs - this.analysis.startMs);
    for (const record of this.records) {
      const activation = finite(record.activationMs) ? record.activationMs : this.analysis.startMs;
      const end = finite(record.endMs) ? record.endMs : this.analysis.endMs;
      const active = currentMs >= activation;
      const complete = currentMs >= end;
      if (record.active !== active) {
        record.active = active;
        record.element.classList.toggle("is-active", active);
        this.setConnectorState(record, active);
      }
      record.element.classList.toggle("is-complete", complete);

      if (!active) {
        record.stateElement.textContent = "queued";
      } else if (!complete) {
        record.stateElement.textContent = `running ${formatDurationMs(Math.max(0, currentMs - activation))}`;
      } else {
        record.stateElement.textContent = verdictLabel(record.branch);
      }

      for (const segment of record.segments) {
        const visibleEnd = Math.min(segment.endMs, currentMs);
        const visibleMs = Math.max(0, visibleEnd - segment.startMs);
        const width = Math.max(0, (visibleMs / domainMs) * 100);
        segment.element.style.width = `${width.toFixed(3)}%`;
      }
    }
  }
}
