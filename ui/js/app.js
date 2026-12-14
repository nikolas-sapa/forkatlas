import { catalogLabel, discoverCatalog, extractDroppedFiles, loadRun, parseDroppedRuns } from "./data.js";
import { analyzeRun, matchingBaseline } from "./metrics.js";
import { escapeHtml, formatDateTime, formatDurationMs, shortSha } from "./format.js";
import { isSampleRun } from "./schema.js";
import { BranchTree, renderLegend } from "./tree.js";
import { TimelineScrubber } from "./timeline.js";
import { renderBranchDetail, renderReceipts } from "./receipts.js";
import { renderComparison } from "./compare.js";

const elements = {
  app: document.getElementById("app"),
  sampleBanner: document.getElementById("sampleBanner"),
  runSelect: document.getElementById("runSelect"),
  singleModeButton: document.getElementById("singleModeButton"),
  compareModeButton: document.getElementById("compareModeButton"),
  compareBar: document.getElementById("compareBar"),
  comparePicker: document.getElementById("comparePicker"),
  autoCompareButton: document.getElementById("autoCompareButton"),
  chooseFolderButton: document.getElementById("chooseFolderButton"),
  emptyChooseFolderButton: document.getElementById("emptyChooseFolderButton"),
  folderPicker: document.getElementById("folderPicker"),
  emptyState: document.getElementById("emptyState"),
  emptyMessage: document.getElementById("emptyMessage"),
  runView: document.getElementById("runView"),
  compareView: document.getElementById("compareView"),
  runTitle: document.getElementById("runTitle"),
  runMeta: document.getElementById("runMeta"),
  heroGreenTime: document.getElementById("heroGreenTime"),
  heroGreenBranch: document.getElementById("heroGreenBranch"),
  scrubberPanel: document.getElementById("scrubberPanel"),
  treeLegend: document.getElementById("treeLegend"),
  treeContainer: document.getElementById("treeContainer"),
  receiptsContainer: document.getElementById("receiptsContainer"),
  compareContainer: document.getElementById("compareContainer"),
  branchDrawer: document.getElementById("branchDrawer"),
  branchDrawerTitle: document.getElementById("branchDrawerTitle"),
  branchDrawerBody: document.getElementById("branchDrawerBody"),
  closeDrawerButton: document.getElementById("closeDrawerButton"),
  dropOverlay: document.getElementById("dropOverlay"),
};

const state = {
  entries: [],
  runsById: new Map(),
  mode: "single",
  selectedRunId: null,
  compareIds: new Set(),
  currentRun: null,
  currentAnalysis: null,
  tree: null,
  scrubber: null,
  loadSequence: 0,
};

function toast(message, type = "info") {
  const node = document.createElement("div");
  node.className = `status-toast${type === "error" ? " status-toast--error" : ""}`;
  node.textContent = message;
  document.body.append(node);
  setTimeout(() => node.remove(), type === "error" ? 7200 : 4200);
}

function consoleWarnRun(run) {
  if (run?._validationErrors?.length) {
    console.warn(`[forkatlas ui] schema warnings for ${run.runId}`, run._validationErrors);
  }
  if (run?._branchFileErrors?.length) {
    console.info(`[forkatlas ui] branch files not present for some indexes in ${run.runId}; embedded manifest records were used when available`, run._branchFileErrors);
  }
}

function updateSampleChrome(runs) {
  const sample = runs.some(isSampleRun);
  elements.sampleBanner.hidden = !sample;
  elements.app.classList.toggle("is-sample", sample);
}

function updateUrl() {
  const url = new URL(window.location.href);
  url.searchParams.delete("run");
  url.searchParams.delete("compare");
  if (state.mode === "single" && state.selectedRunId) {
    url.searchParams.set("run", state.selectedRunId);
  }
  if (state.mode === "compare" && state.compareIds.size) {
    url.searchParams.set("compare", [...state.compareIds].join(","));
  }
  try {
    window.history.replaceState({}, "", url);
  } catch {
    // file:// URLs can reject history mutation in some browsers.
  }
}

function entryFor(runId) {
  return state.entries.find((entry) => entry.runId === runId) ?? null;
}

async function getRun(runId) {
  if (state.runsById.has(runId)) return state.runsById.get(runId);
  const entry = entryFor(runId);
  if (!entry) throw new Error(`Run ${runId} is not in the catalog`);
  const run = await loadRun(entry);
  consoleWarnRun(run);
  state.runsById.set(runId, run);
  return run;
}

function addOrReplaceEntries(entries) {
  for (const entry of entries) {
    const index = state.entries.findIndex((candidate) => candidate.runId === entry.runId);
    if (index >= 0) state.entries.splice(index, 1, entry);
    else state.entries.push(entry);
    if (entry.droppedRun) state.runsById.set(entry.runId, entry.droppedRun);
  }
  state.entries.sort((a, b) => {
    const task = String(a.task ?? "").localeCompare(String(b.task ?? ""));
    if (task !== 0) return task;
    const factor = (a.branchFactor ?? 0) - (b.branchFactor ?? 0);
    if (factor !== 0) return factor;
    return (a.rep ?? 0) - (b.rep ?? 0);
  });
  renderRunSelect();
  renderComparePicker();
}

function renderRunSelect() {
  elements.runSelect.innerHTML = "";
  for (const entry of state.entries) {
    const option = document.createElement("option");
    option.value = entry.runId;
    option.textContent = catalogLabel(entry);
    elements.runSelect.append(option);
  }
  elements.runSelect.disabled = state.entries.length === 0;
  if (state.selectedRunId) elements.runSelect.value = state.selectedRunId;
}

function compareChipLabel(entry) {
  const factor = Number.isInteger(entry.branchFactor) ? `N=${entry.branchFactor}` : "N=?";
  const rep = Number.isInteger(entry.rep) ? `r${entry.rep}` : "r?";
  const sample = entry.sample ? " · SAMPLE" : "";
  const arm = entry.arm ? `${entry.arm}` : "";
  const short = String(entry.runId ?? "").replace(/^fk-(devin-)?/, "").slice(-6);
  return `${factor} ${rep} · ${arm ? arm + " · " : ""}${entry.task ?? entry.runId} · ${short}${sample}`;
}

function renderComparePicker() {
  elements.comparePicker.innerHTML = "";
  for (const entry of state.entries) {
    const label = document.createElement("label");
    label.className = "compare-chip";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = entry.runId;
    input.checked = state.compareIds.has(entry.runId);
    input.addEventListener("change", () => {
      if (input.checked) state.compareIds.add(entry.runId);
      else state.compareIds.delete(entry.runId);
      if (state.mode === "compare") void loadComparison([...state.compareIds]);
    });
    const span = document.createElement("span");
    span.textContent = compareChipLabel(entry);
    label.append(input, span);
    elements.comparePicker.append(label);
  }
}

function setMode(mode) {
  state.mode = mode;
  elements.singleModeButton.classList.toggle("is-active", mode === "single");
  elements.compareModeButton.classList.toggle("is-active", mode === "compare");
  elements.compareBar.hidden = mode !== "compare";
  updateUrl();
}

function showEmpty(message) {
  elements.emptyState.hidden = false;
  elements.runView.hidden = true;
  elements.compareView.hidden = true;
  elements.emptyMessage.textContent = message;
}

function showRunShell() {
  elements.emptyState.hidden = true;
  elements.runView.hidden = false;
  elements.compareView.hidden = true;
}

function showCompareShell() {
  elements.emptyState.hidden = true;
  elements.runView.hidden = true;
  elements.compareView.hidden = false;
}

function destroyReplayArtifacts() {
  if (state.scrubber) state.scrubber.destroy();
  state.scrubber = null;
  state.tree = null;
  closeDrawer();
}

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function countUpDuration(el, targetMs) {
  if (el._countUpRaf) cancelAnimationFrame(el._countUpRaf);
  if (!Number.isFinite(targetMs) || reduceMotion) {
    el.textContent = formatDurationMs(targetMs);
    return;
  }
  const durationReal = 1100;
  const start = performance.now();
  function tick(now) {
    const t = Math.min(1, (now - start) / durationReal);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = formatDurationMs(Math.round(targetMs * eased));
    if (t < 1) el._countUpRaf = requestAnimationFrame(tick);
    else { el.textContent = formatDurationMs(targetMs); el._countUpRaf = null; }
  }
  el._countUpRaf = requestAnimationFrame(tick);
}

function metaChip(label, value) {
  return `<span class="meta-chip">${escapeHtml(label)} <strong>${escapeHtml(value ?? "—")}</strong></span>`;
}

function renderRunHeader(run, analysis) {
  const eyebrow = document.getElementById("runEyebrow");
  if (eyebrow) eyebrow.textContent = `survey · ${run.task} · ${run.arm} arm · factor ${run.branchFactor} · rep ${run.rep}`;
  elements.runTitle.textContent = `${run.task} / N=${run.branchFactor}`;
  const model = run.model ? `${run.harness} · ${run.model}` : run.harness;
  elements.runMeta.innerHTML = [
    metaChip("run", run.runId),
    metaChip("arm", run.arm),
    metaChip("rep", String(run.rep)),
    metaChip("harness", model),
    metaChip("fixture", run.fixtureVersion),
    metaChip("started", formatDateTime(run.startedAt)),
    metaChip("sha", shortSha(run.forkatlasGitSha)),
    run.operatorNotes ? metaChip("notes", run.operatorNotes) : "",
  ].join("");

  if (analysis.winner) {
    countUpDuration(elements.heroGreenTime, analysis.wallClockToFirstGreenMs);
    elements.heroGreenTime.classList.remove("no-green");
    elements.heroGreenBranch.textContent = `B${analysis.winner.branchIndex} · ${analysis.winner.strategy}`;
  } else {
    elements.heroGreenTime.textContent = "NO GREEN";
    elements.heroGreenTime.classList.add("no-green");
    elements.heroGreenBranch.textContent = "no branch passed clean-fork verification";
  }
}

async function loadBaselineIfAvailable(run) {
  const loadedRuns = [...state.runsById.values()];
  const existing = matchingBaseline(run, loadedRuns);
  if (existing) return existing;
  const baselineEntry = state.entries.find((entry) => entry.runId !== run.runId
    && entry.task === run.task
    && entry.arm === run.arm
    && entry.rep === run.rep
    && entry.branchFactor === 1) ?? state.entries.find((entry) => entry.runId !== run.runId
    && entry.task === run.task
    && entry.arm === run.arm
    && entry.branchFactor === 1);
  if (!baselineEntry) return null;
  try {
    return await getRun(baselineEntry.runId);
  } catch (error) {
    console.warn("[forkatlas ui] unable to load baseline", error);
    return null;
  }
}

function closeDrawer() {
  elements.branchDrawer.hidden = true;
  if (state.tree) state.tree.select(NaN);
}

function openBranchDrawer(branch) {
  if (!state.currentRun || !state.currentAnalysis) return;
  elements.branchDrawerTitle.textContent = `B${branch.branchIndex} · ${branch.strategy}`;
  elements.branchDrawerBody.innerHTML = renderBranchDetail(branch, state.currentRun, state.currentAnalysis);
  elements.branchDrawer.hidden = false;
  if (state.tree) state.tree.select(branch.branchIndex);
}

async function renderSingleRun(run, sequence) {
  destroyReplayArtifacts();
  showRunShell();
  const analysis = analyzeRun(run);
  state.currentRun = run;
  state.currentAnalysis = analysis;
  updateSampleChrome([run]);
  renderRunHeader(run, analysis);
  renderLegend(elements.treeLegend);

  const baseline = await loadBaselineIfAvailable(run);
  if (sequence !== undefined && sequence !== state.loadSequence) return;
  const baselineAnalysis = baseline ? analyzeRun(baseline) : null;
  renderReceipts(elements.receiptsContainer, run, analysis, baselineAnalysis);

  state.tree = new BranchTree(elements.treeContainer, run, analysis, {
    onSelect: openBranchDrawer,
  });
  state.scrubber = new TimelineScrubber(elements.scrubberPanel, analysis, (timeMs) => {
    state.tree?.update(timeMs);
  });
  state.tree.update(analysis.endMs);
}

async function loadSingle(runId, options = {}) {
  const sequence = ++state.loadSequence;
  try {
    const run = await getRun(runId);
    if (sequence !== state.loadSequence) return;
    state.selectedRunId = runId;
    elements.runSelect.value = runId;
    setMode("single");
    await renderSingleRun(run, sequence);
    if (options.updateUrl !== false) updateUrl();
  } catch (error) {
    console.error(error);
    showEmpty(`Unable to load ${runId}. Serve the repository root so data/runs is reachable, or drop the run folder directly onto this page.`);
    toast(`Unable to load ${runId}`, "error");
  }
}

function autoComparisonIds() {
  const referenceRun = state.currentRun;
  const referenceEntry = referenceRun
    ? { task: referenceRun.task, arm: referenceRun.arm }
    : state.entries.find((entry) => entry.runId === state.selectedRunId) ?? state.entries[0];
  if (!referenceEntry) return [];

  const sameCell = state.entries.filter((entry) => entry.task === referenceEntry.task && entry.arm === referenceEntry.arm);
  const selected = [];
  for (const factor of [1, 2, 4]) {
    const candidates = sameCell
      .filter((entry) => entry.branchFactor === factor)
      .sort((a, b) => (a.rep ?? 0) - (b.rep ?? 0));
    if (candidates[0]) selected.push(candidates[0].runId);
  }
  if (selected.length >= 2) return selected;

  const byFactor = new Map();
  for (const entry of sameCell) {
    if (!byFactor.has(entry.branchFactor)) byFactor.set(entry.branchFactor, entry);
  }
  return [...byFactor.values()].slice(0, 4).map((entry) => entry.runId);
}

async function loadComparison(runIds) {
  const ids = runIds.filter(Boolean);
  state.compareIds = new Set(ids);
  renderComparePicker();
  setMode("compare");
  showCompareShell();
  destroyReplayArtifacts();

  if (!ids.length) {
    updateSampleChrome([]);
    renderComparison(elements.compareContainer, []);
    updateUrl();
    return;
  }

  const sequence = ++state.loadSequence;
  const results = await Promise.allSettled(ids.map((id) => getRun(id)));
  if (sequence !== state.loadSequence) return;

  const runs = [];
  const failures = [];
  for (const [index, result] of results.entries()) {
    if (result.status === "fulfilled") runs.push(result.value);
    else failures.push(`${ids[index]}: ${result.reason.message}`);
  }
  if (failures.length) toast(`Some comparison runs failed to load: ${failures.join(" | ")}`, "error");

  updateSampleChrome(runs);
  renderComparison(elements.compareContainer, runs);
  updateUrl();
}

function filesHaveDragPayload(event) {
  return [...(event.dataTransfer?.types ?? [])].includes("Files");
}

async function handleDroppedFiles(dataTransfer) {
  try {
    const files = await extractDroppedFiles(dataTransfer);
    if (!files.length) {
      toast("No files found in drop", "error");
      return;
    }
    const { entries, errors } = await parseDroppedRuns(files);
    if (errors.length) {
      console.warn("[forkatlas ui] dropped data warnings", errors);
      toast(errors.slice(0, 3).join(" | "), "error");
    }
    if (!entries.length) return;

    addOrReplaceEntries(entries);
    toast(`Loaded ${entries.length} dropped run${entries.length === 1 ? "" : "s"} (${files.length} files)`);
    if (entries.length === 1) {
      state.compareIds.clear();
      await loadSingle(entries[0].runId);
    } else {
      state.currentRun = null;
      await loadComparison(entries.map((entry) => entry.runId));
    }
  } catch (error) {
    console.error(error);
    toast(`Drop failed: ${error.message}`, "error");
  }
}

async function handleFolderPicker(files) {
  const fileEntries = [...files].map((file) => ({
    file,
    path: file.webkitRelativePath || file.name,
  }));
  if (!fileEntries.length) return;
  const { entries, errors } = await parseDroppedRuns(fileEntries);
  if (errors.length) {
    console.warn("[forkatlas ui] folder warnings", errors);
    toast(errors.slice(0, 3).join(" | "), "error");
  }
  if (!entries.length) return;
  addOrReplaceEntries(entries);
  if (entries.length === 1) await loadSingle(entries[0].runId);
  else await loadComparison(entries.map((entry) => entry.runId));
}

function bindEvents() {
  elements.runSelect.addEventListener("change", () => {
    void loadSingle(elements.runSelect.value);
  });

  elements.singleModeButton.addEventListener("click", () => {
    if (state.selectedRunId) void loadSingle(state.selectedRunId);
    else if (state.entries[0]) void loadSingle(state.entries[0].runId);
  });

  elements.compareModeButton.addEventListener("click", () => {
    const ids = state.compareIds.size ? [...state.compareIds] : autoComparisonIds();
    void loadComparison(ids);
  });

  elements.autoCompareButton.addEventListener("click", () => {
    void loadComparison(autoComparisonIds());
  });

  const openPicker = () => elements.folderPicker.click();
  elements.chooseFolderButton.addEventListener("click", openPicker);
  elements.emptyChooseFolderButton.addEventListener("click", openPicker);
  elements.folderPicker.addEventListener("change", () => {
    void handleFolderPicker(elements.folderPicker.files);
    elements.folderPicker.value = "";
  });

  elements.closeDrawerButton.addEventListener("click", closeDrawer);
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeDrawer();
  });

  window.addEventListener("resize", () => {
    state.tree?.layoutConnectors();
    if (state.tree && state.currentAnalysis) state.tree.update(state.tree.currentMs ?? state.currentAnalysis.endMs);
  });

  let dragDepth = 0;
  window.addEventListener("dragenter", (event) => {
    if (!filesHaveDragPayload(event)) return;
    event.preventDefault();
    dragDepth += 1;
    elements.dropOverlay.hidden = false;
  });
  window.addEventListener("dragover", (event) => {
    if (!filesHaveDragPayload(event)) return;
    event.preventDefault();
  });
  window.addEventListener("dragleave", (event) => {
    if (!filesHaveDragPayload(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) elements.dropOverlay.hidden = true;
  });
  window.addEventListener("drop", (event) => {
    if (!filesHaveDragPayload(event)) return;
    event.preventDefault();
    dragDepth = 0;
    elements.dropOverlay.hidden = true;
    void handleDroppedFiles(event.dataTransfer);
  });
}

function defaultRunEntry(entries) {
  return [...entries].sort((a, b) => (b.branchFactor ?? 0) - (a.branchFactor ?? 0)
    || String(a.task ?? "").localeCompare(String(b.task ?? ""))
    || (a.rep ?? 0) - (b.rep ?? 0))[0] ?? null;
}

async function initialize() {
  bindEvents();
  renderLegend(elements.treeLegend);
  const params = new URLSearchParams(window.location.search);
  const forceSample = params.get("sample") === "1";
  const catalog = await discoverCatalog({ forceSample });
  state.entries = catalog.entries;
  renderRunSelect();
  renderComparePicker();

  if (!state.entries.length) {
    console.warn("[forkatlas ui] no catalog entries", catalog.errors);
    showEmpty("No run index could be fetched. If you opened index.html through file://, browser security blocks fetch(). Drag a run folder onto this page, or run ./serve.sh from ui/ and open http://localhost:8000/ui/.");
    return;
  }

  const compareParam = params.get("compare");
  const runParam = params.get("run");
  if (compareParam) {
    const requested = compareParam.split(",").map((id) => id.trim()).filter(Boolean);
    for (const runId of requested) {
      if (!entryFor(runId)) {
        state.entries.push({
          runId,
          baseUrl: `../data/runs/${encodeURIComponent(runId)}`,
          sourceKind: "real",
          sample: false,
        });
      }
    }
    renderRunSelect();
    renderComparePicker();
    await loadComparison(requested.length ? requested : autoComparisonIds());
    return;
  }

  if (runParam) {
    if (!entryFor(runParam)) {
      state.entries.unshift({
        runId: runParam,
        baseUrl: `../data/runs/${encodeURIComponent(runParam)}`,
        sourceKind: "real",
        sample: false,
      });
      renderRunSelect();
      renderComparePicker();
    }
    await loadSingle(runParam, { updateUrl: false });
    return;
  }

  const fallbackEntry = defaultRunEntry(state.entries);
  if (fallbackEntry) await loadSingle(fallbackEntry.runId, { updateUrl: false });
}

void initialize();
