import { cloneRunWithBranches, sortBranches, validateBranchRecord, validateRunManifest } from "./schema.js";

const REAL_ROOT_CANDIDATES = ["../data/runs", "./data/runs"];
const SAMPLE_ROOT = "./sample-data";

async function fetchJson(url) {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.json();
}

async function fetchText(url) {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.text();
}

function encodePath(path) {
  return String(path)
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function joinUrl(base, path = "") {
  const cleanBase = String(base).replace(/\/+$/, "");
  const cleanPath = encodePath(String(path).replace(/^\/+/, ""));
  return cleanPath ? `${cleanBase}/${cleanPath}` : cleanBase;
}

function unique(values) {
  return [...new Set(values)];
}

function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeIndex(payload, baseUrl, sourceKind) {
  const list = Array.isArray(payload) ? payload : Array.isArray(payload?.runs) ? payload.runs : [];
  const catalogSample = payload?.sample === true || sourceKind === "sample";
  return list
    .map((item) => {
      if (typeof item === "string") {
        return {
          runId: item,
          baseUrl: joinUrl(baseUrl, item),
          sample: catalogSample,
          sourceKind,
        };
      }
      if (!isObject(item)) return null;
      const runId = item.runId ?? item.id;
      if (typeof runId !== "string" || !runId) return null;
      return {
        ...item,
        runId,
        baseUrl: item.baseUrl ?? item.url ?? joinUrl(baseUrl, item.path ?? runId),
        sample: item.sample === true || catalogSample,
        sourceKind,
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      const task = String(a.task ?? "").localeCompare(String(b.task ?? ""));
      if (task !== 0) return task;
      const arm = String(a.arm ?? "").localeCompare(String(b.arm ?? ""));
      if (arm !== 0) return arm;
      const factor = (a.branchFactor ?? 0) - (b.branchFactor ?? 0);
      if (factor !== 0) return factor;
      return (a.rep ?? 0) - (b.rep ?? 0);
    });
}

export async function discoverCatalog(options = {}) {
  const errors = [];
  if (!options.forceSample) {
    for (const root of REAL_ROOT_CANDIDATES) {
      try {
        const payload = await fetchJson(joinUrl(root, "index.json"));
        const entries = normalizeIndex(payload, root, "real");
        if (entries.length > 0) return { entries, sourceKind: "real", errors };
        errors.push(`${root}/index.json contained no runs`);
      } catch (error) {
        errors.push(`${root}/index.json: ${error.message}`);
      }
    }
  }

  try {
    const payload = await fetchJson(joinUrl(SAMPLE_ROOT, "index.json"));
    const entries = normalizeIndex(payload, SAMPLE_ROOT, "sample");
    if (entries.length > 0) return { entries, sourceKind: "sample", errors };
    errors.push(`${SAMPLE_ROOT}/index.json contained no runs`);
  } catch (error) {
    errors.push(`${SAMPLE_ROOT}/index.json: ${error.message}`);
  }

  return { entries: [], sourceKind: "none", errors };
}

function branchIndexesForRun(manifest) {
  const embeddedIndexes = Array.isArray(manifest.branches)
    ? manifest.branches.map((branch) => branch?.branchIndex).filter(Number.isInteger)
    : [];
  const conventional = Array.from({ length: manifest.branchFactor ?? 0 }, (_, index) => index + 1);
  return unique([...embeddedIndexes, ...conventional]);
}

async function fetchBranchFile(baseUrl, branchIndex) {
  const url = joinUrl(joinUrl(baseUrl, "branches"), `${branchIndex}.json`);
  try {
    const branch = await fetchJson(url);
    return { branch, branchIndex, url, error: null };
  } catch (error) {
    return { branch: null, branchIndex, url, error };
  }
}

function parseNdjson(text) {
  const events = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const event = JSON.parse(trimmed);
      if (isObject(event)) events.push(event);
    } catch {
      // Malformed lines in raw telemetry should not prevent replay.
    }
    if (events.length >= 500) break;
  }
  return events;
}

function eventUrlCandidates(baseUrl, eventsPath) {
  const clean = String(eventsPath ?? "").replace(/^\.\//, "").replace(/^\/+/, "");
  if (!clean) return [];
  const branchesBase = joinUrl(baseUrl, "branches");
  const candidates = clean.startsWith("branches/")
    ? [joinUrl(baseUrl, clean)]
    : [joinUrl(branchesBase, clean), joinUrl(baseUrl, clean)];
  const branchFileName = clean.split("/").at(-1);
  if (branchFileName && branchFileName !== clean) candidates.push(joinUrl(branchesBase, branchFileName));
  return unique(candidates);
}

async function attachBranchEvents(run) {
  await Promise.all(run.branches.map(async (branch) => {
    if (!branch.eventsPath) return;
    for (const url of eventUrlCandidates(run._baseUrl, branch.eventsPath)) {
      try {
        branch._events = parseNdjson(await fetchText(url));
        branch._eventsUrl = url;
        return;
      } catch {
        // Try the next conventional location.
      }
    }
    branch._events = [];
  }));
}

export async function loadRunAt(baseUrl, sourceKind = "real") {
  const manifestUrl = joinUrl(baseUrl, "manifest.json");
  const manifest = await fetchJson(manifestUrl);
  const embeddedBranches = Array.isArray(manifest.branches) ? manifest.branches : [];
  const byIndex = new Map();

  for (const branch of embeddedBranches) {
    if (isObject(branch) && Number.isInteger(branch.branchIndex)) byIndex.set(branch.branchIndex, branch);
  }

  const branchResults = await Promise.all(branchIndexesForRun(manifest).map((index) => fetchBranchFile(baseUrl, index)));
  const branchFileErrors = [];
  for (const result of branchResults) {
    if (result.branch) {
      byIndex.set(result.branch.branchIndex ?? result.branchIndex, result.branch);
    } else if (!byIndex.has(result.branchIndex)) {
      branchFileErrors.push(`${result.branchIndex}.json: ${result.error.message}`);
    }
  }

  const branches = sortBranches([...byIndex.values()]);
  if (branches.length === 0) {
    throw new Error(`No branch records found in manifest or branches/*.json at ${baseUrl}`);
  }

  const run = cloneRunWithBranches(manifest, branches);
  run._baseUrl = baseUrl;
  run._manifestUrl = manifestUrl;
  run._sourceKind = sourceKind;
  run._branchFileErrors = branchFileErrors;
  run._validationErrors = validateRunManifest(run);
  await attachBranchEvents(run);
  return run;
}

export async function loadRun(entry) {
  if (entry?.droppedRun) return entry.droppedRun;
  if (!entry?.runId) throw new Error("Catalog entry has no runId");

  const candidates = unique([
    entry.baseUrl,
    ...REAL_ROOT_CANDIDATES.map((root) => joinUrl(root, entry.runId)),
    joinUrl(SAMPLE_ROOT, joinUrl("runs", entry.runId)),
  ].filter(Boolean));

  const failures = [];
  for (const baseUrl of candidates) {
    try {
      return await loadRunAt(baseUrl, entry.sourceKind ?? "real");
    } catch (error) {
      failures.push(`${baseUrl}: ${error.message}`);
    }
  }
  throw new Error(`Unable to load ${entry.runId}. ${failures.join(" | ")}`);
}

function fileEntryName(fileEntry) {
  return fileEntry.path.split("/").at(-1) ?? fileEntry.file.name;
}

function dirname(path) {
  const parts = path.split("/");
  parts.pop();
  return parts.join("/");
}

function isManifestLike(object) {
  return isObject(object)
    && typeof object.runId === "string"
    && typeof object.task === "string"
    && typeof object.arm === "string"
    && Number.isInteger(object.branchFactor)
    && Array.isArray(object.branches);
}

function isBranchLike(object) {
  return isObject(object)
    && typeof object.runId === "string"
    && typeof object.task === "string"
    && Number.isInteger(object.branchIndex)
    && isObject(object.timestamps);
}

async function readFileEntry(entry, path, output) {
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    output.push({ file, path: `${path}${entry.name}` });
    return;
  }
  if (entry.isDirectory) {
    const reader = entry.createReader();
    while (true) {
      const children = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
      if (!children.length) break;
      await Promise.all(children.map((child) => readFileEntry(child, `${path}${entry.name}/`, output)));
    }
  }
}

export async function extractDroppedFiles(dataTransfer) {
  const output = [];
  const items = [...(dataTransfer?.items ?? [])];
  const entries = items
    .map((item) => (typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null))
    .filter(Boolean);

  if (entries.length > 0) {
    for (const entry of entries) await readFileEntry(entry, "", output);
    return output;
  }

  return [...(dataTransfer?.files ?? [])].map((file) => ({
    file,
    path: file.webkitRelativePath || file.name,
  }));
}

async function attachDroppedEvents(run, baseDir, fileEntries) {
  await Promise.all(run.branches.map(async (branch) => {
    if (!branch.eventsPath) return;
    const cleanEventsPath = branch.eventsPath.replace(/^\.\//, "").replace(/^\/+/, "");
    const fileName = cleanEventsPath.split("/").at(-1);
    const candidates = fileEntries.filter((fileEntry) => {
      if (!fileEntryName(fileEntry).endsWith(".ndjson")) return false;
      const inThisRunTree = !baseDir || fileEntry.path.startsWith(`${baseDir}/`);
      if (!inThisRunTree) return false;
      return fileEntry.path.endsWith(`/${cleanEventsPath}`)
        || fileEntry.path.endsWith(`/branches/${fileName}`)
        || fileEntry.path === cleanEventsPath;
    });
    const match = candidates[0];
    if (!match) {
      branch._events = [];
      return;
    }
    try {
      branch._events = parseNdjson(await match.file.text());
      branch._eventsUrl = match.path;
    } catch {
      branch._events = [];
    }
  }));
}

function makeDroppedEntry(run, fileCount) {
  const validationErrors = validateRunManifest(run);
  run._validationErrors = validationErrors;
  run._sourceKind = "dropped";
  run._baseUrl = "local drop";
  run._branchFileErrors = [];
  return {
    runId: run.runId,
    task: run.task,
    arm: run.arm,
    branchFactor: run.branchFactor,
    rep: run.rep,
    startedAt: run.startedAt,
    sample: run.sample === true,
    sourceKind: "dropped",
    droppedRun: run,
    fileCount,
  };
}

export async function parseDroppedRuns(fileEntries) {
  const parsed = [];
  const errors = [];

  for (const fileEntry of fileEntries) {
    if (!fileEntryName(fileEntry).endsWith(".json")) continue;
    try {
      const text = await fileEntry.file.text();
      parsed.push({ ...fileEntry, object: JSON.parse(text) });
    } catch (error) {
      errors.push(`${fileEntry.path}: ${error.message}`);
    }
  }

  const manifestFiles = parsed.filter((fileEntry) => isManifestLike(fileEntry.object));
  if (manifestFiles.length === 0) {
    errors.push("No schema-shaped manifest.json found in the dropped files");
    return { entries: [], errors };
  }

  const entries = [];
  const claimed = new Set();

  for (const manifestFile of manifestFiles) {
    const manifest = manifestFile.object;
    const baseDir = dirname(manifestFile.path);
    const byIndex = new Map();

    for (const branch of manifest.branches) {
      if (isBranchLike(branch)) byIndex.set(branch.branchIndex, branch);
    }

    for (const fileEntry of parsed) {
      if (fileEntry === manifestFile || !isBranchLike(fileEntry.object)) continue;
      const branch = fileEntry.object;
      if (branch.runId !== manifest.runId) continue;
      const inThisRunTree = !baseDir || fileEntry.path.startsWith(`${baseDir}/`);
      if (!inThisRunTree && byIndex.has(branch.branchIndex)) continue;
      if (!inThisRunTree) continue;
      byIndex.set(branch.branchIndex, branch);
      claimed.add(fileEntry.path);
    }

    const branches = sortBranches([...byIndex.values()]);
    if (branches.length === 0) {
      errors.push(`${manifest.runId}: no branch records found`);
      continue;
    }

    const run = cloneRunWithBranches(manifest, branches);
    await attachDroppedEvents(run, baseDir, fileEntries);
    entries.push(makeDroppedEntry(run, fileEntries.length));

    for (const branch of branches) {
      const branchErrors = validateBranchRecord(branch, `${run.runId}.branches[${branch.branchIndex}]`);
      if (branchErrors.length) errors.push(...branchErrors);
    }
  }

  const orphanBranches = parsed.filter((fileEntry) => isBranchLike(fileEntry.object) && !claimed.has(fileEntry.path));
  if (orphanBranches.length > 0 && entries.length === 0) {
    errors.push("Branch JSON files were found, but no matching manifest could be assembled");
  }

  return { entries, errors };
}

export function catalogLabel(entry) {
  const samplePrefix = entry.sample ? "SAMPLE · " : "";
  const task = entry.task ?? "run";
  const arm = entry.arm ? ` · ${entry.arm}` : "";
  const factor = Number.isInteger(entry.branchFactor) ? ` · N=${entry.branchFactor}` : "";
  const rep = Number.isInteger(entry.rep) ? ` · rep ${entry.rep}` : "";
  return `${samplePrefix}${task}${arm}${factor}${rep} — ${entry.runId}`;
}
