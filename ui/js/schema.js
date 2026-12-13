export const VERDICTS = new Set([
  "pass",
  "fail",
  "rejected_test_tampering",
  "invalid_fork",
  "timeout",
  "harness_error",
]);

export const ARMS = new Set(["diverse", "unguided"]);

export const VERDICT_LABELS = {
  pass: "pass",
  fail: "fail",
  rejected_test_tampering: "rejected",
  invalid_fork: "invalid fork",
  timeout: "timeout",
  harness_error: "harness error",
};

export const TIMESTAMP_FIELDS = [
  "createdMs",
  "readyMs",
  "promptStartMs",
  "promptEndMs",
  "forkStartMs",
  "forkReadyMs",
  "verifyStartMs",
  "verifyEndMs",
];

const REQUIRED_MANIFEST_FIELDS = [
  "runId",
  "task",
  "arm",
  "branchFactor",
  "rep",
  "harness",
  "forkatlasGitSha",
  "fixtureVersion",
  "startedAt",
  "branches",
];

const REQUIRED_BRANCH_FIELDS = [
  "runId",
  "task",
  "arm",
  "branchFactor",
  "branchIndex",
  "rep",
  "strategy",
  "machineType",
  "timestamps",
];

function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function typeError(path, expected, value) {
  return `${path} must be ${expected}; got ${Array.isArray(value) ? "array" : typeof value}`;
}

export function validateBranchRecord(branch, path = "branch") {
  const errors = [];
  if (!isObject(branch)) return [`${path} must be an object`];

  for (const field of REQUIRED_BRANCH_FIELDS) {
    if (!(field in branch)) errors.push(`${path}.${field} is missing`);
  }

  if ("runId" in branch && typeof branch.runId !== "string") errors.push(typeError(`${path}.runId`, "string", branch.runId));
  if ("task" in branch && typeof branch.task !== "string") errors.push(typeError(`${path}.task`, "string", branch.task));
  if ("arm" in branch && !ARMS.has(branch.arm)) errors.push(`${path}.arm must be diverse or unguided`);
  if ("branchFactor" in branch && (!Number.isInteger(branch.branchFactor) || branch.branchFactor < 1)) errors.push(`${path}.branchFactor must be a positive integer`);
  if ("branchIndex" in branch && (!Number.isInteger(branch.branchIndex) || branch.branchIndex < 0)) errors.push(`${path}.branchIndex must be a non-negative integer`);
  if ("rep" in branch && (!Number.isInteger(branch.rep) || branch.rep < 1)) errors.push(`${path}.rep must be a positive integer`);
  if ("strategy" in branch && typeof branch.strategy !== "string") errors.push(typeError(`${path}.strategy`, "string", branch.strategy));
  if ("machineType" in branch && typeof branch.machineType !== "string") errors.push(typeError(`${path}.machineType`, "string", branch.machineType));

  if ("timestamps" in branch) {
    if (!isObject(branch.timestamps)) {
      errors.push(typeError(`${path}.timestamps`, "object", branch.timestamps));
    } else {
      for (const field of TIMESTAMP_FIELDS) {
        const value = branch.timestamps[field];
        if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
          errors.push(`${path}.timestamps.${field} must be a non-negative finite number`);
        }
      }
    }
  }

  if (branch.sandboxId !== undefined && typeof branch.sandboxId !== "string") errors.push(typeError(`${path}.sandboxId`, "string", branch.sandboxId));
  if (branch.conversationId !== undefined && typeof branch.conversationId !== "string") errors.push(typeError(`${path}.conversationId`, "string", branch.conversationId));
  if (branch.vmSeconds !== undefined && !Number.isFinite(branch.vmSeconds)) errors.push(typeError(`${path}.vmSeconds`, "number", branch.vmSeconds));
  if (branch.vmCostUsd !== undefined && !Number.isFinite(branch.vmCostUsd)) errors.push(typeError(`${path}.vmCostUsd`, "number", branch.vmCostUsd));
  if (branch.initialHashMatch !== undefined && typeof branch.initialHashMatch !== "boolean") errors.push(typeError(`${path}.initialHashMatch`, "boolean", branch.initialHashMatch));
  if (branch.verdict !== undefined && !VERDICTS.has(branch.verdict)) errors.push(`${path}.verdict is not in the schema union`);
  if (branch.verifyDetail !== undefined && typeof branch.verifyDetail !== "string") errors.push(typeError(`${path}.verifyDetail`, "string", branch.verifyDetail));
  if (branch.eventsPath !== undefined && typeof branch.eventsPath !== "string") errors.push(typeError(`${path}.eventsPath`, "string", branch.eventsPath));
  if (branch.error !== undefined && typeof branch.error !== "string") errors.push(typeError(`${path}.error`, "string", branch.error));

  if (branch.tokens !== undefined) {
    if (!isObject(branch.tokens)) {
      errors.push(typeError(`${path}.tokens`, "object", branch.tokens));
    } else {
      for (const field of ["input", "output", "cacheRead", "cacheWrite"]) {
        if (!Number.isFinite(branch.tokens[field])) errors.push(`${path}.tokens.${field} must be a finite number`);
      }
    }
  }

  if (branch.patchStat !== undefined) {
    if (!isObject(branch.patchStat)) {
      errors.push(typeError(`${path}.patchStat`, "object", branch.patchStat));
    } else {
      for (const field of ["files", "insertions", "deletions"]) {
        if (!Number.isFinite(branch.patchStat[field])) errors.push(`${path}.patchStat.${field} must be a finite number`);
      }
      if (typeof branch.patchStat.patchText !== "string") errors.push(typeError(`${path}.patchStat.patchText`, "string", branch.patchStat.patchText));
    }
  }

  return errors;
}

export function validateRunManifest(run, path = "manifest") {
  const errors = [];
  if (!isObject(run)) return [`${path} must be an object`];

  for (const field of REQUIRED_MANIFEST_FIELDS) {
    if (!(field in run)) errors.push(`${path}.${field} is missing`);
  }

  if ("runId" in run && typeof run.runId !== "string") errors.push(typeError(`${path}.runId`, "string", run.runId));
  if ("task" in run && typeof run.task !== "string") errors.push(typeError(`${path}.task`, "string", run.task));
  if ("arm" in run && !ARMS.has(run.arm)) errors.push(`${path}.arm must be diverse or unguided`);
  if ("branchFactor" in run && (!Number.isInteger(run.branchFactor) || run.branchFactor < 1)) errors.push(`${path}.branchFactor must be a positive integer`);
  if ("rep" in run && (!Number.isInteger(run.rep) || run.rep < 1)) errors.push(`${path}.rep must be a positive integer`);
  if ("harness" in run && typeof run.harness !== "string") errors.push(typeError(`${path}.harness`, "string", run.harness));
  if (run.model !== undefined && typeof run.model !== "string") errors.push(typeError(`${path}.model`, "string", run.model));
  if ("forkatlasGitSha" in run && typeof run.forkatlasGitSha !== "string") errors.push(typeError(`${path}.forkatlasGitSha`, "string", run.forkatlasGitSha));
  if ("fixtureVersion" in run && typeof run.fixtureVersion !== "string") errors.push(typeError(`${path}.fixtureVersion`, "string", run.fixtureVersion));
  if ("startedAt" in run && (typeof run.startedAt !== "string" || Number.isNaN(Date.parse(run.startedAt)))) errors.push(`${path}.startedAt must be an ISO timestamp string`);
  if (run.operatorNotes !== undefined && typeof run.operatorNotes !== "string") errors.push(typeError(`${path}.operatorNotes`, "string", run.operatorNotes));
  if ("branches" in run && !Array.isArray(run.branches)) errors.push(typeError(`${path}.branches`, "array", run.branches));

  if (Array.isArray(run.branches)) {
    if (Number.isInteger(run.branchFactor) && run.branches.length !== run.branchFactor) {
      errors.push(`${path}.branches contains ${run.branches.length} records but branchFactor is ${run.branchFactor}`);
    }
    const seen = new Set();
    for (const [index, branch] of run.branches.entries()) {
      errors.push(...validateBranchRecord(branch, `${path}.branches[${index}]`));
      if (isObject(branch) && Number.isInteger(branch.branchIndex)) {
        if (seen.has(branch.branchIndex)) errors.push(`${path}.branches has duplicate branchIndex ${branch.branchIndex}`);
        seen.add(branch.branchIndex);
      }
      if (isObject(branch)) {
        if (branch.runId !== run.runId) errors.push(`${path}.branches[${index}].runId does not match manifest runId`);
        if (branch.task !== run.task) errors.push(`${path}.branches[${index}].task does not match manifest task`);
        if (branch.arm !== run.arm) errors.push(`${path}.branches[${index}].arm does not match manifest arm`);
        if (branch.branchFactor !== run.branchFactor) errors.push(`${path}.branches[${index}].branchFactor does not match manifest branchFactor`);
        if (branch.rep !== run.rep) errors.push(`${path}.branches[${index}].rep does not match manifest rep`);
      }
    }
  }

  return errors;
}

export function sortBranches(branches) {
  return [...branches].sort((a, b) => a.branchIndex - b.branchIndex);
}

export function isSampleRun(run) {
  return run?.sample === true || (Array.isArray(run?.branches) && run.branches.some((branch) => branch.sample === true));
}

export function cloneRunWithBranches(manifest, branches) {
  return {
    ...manifest,
    branches: sortBranches(branches),
  };
}
