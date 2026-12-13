export function tokenTotal(tokens) {
  if (!tokens) return NaN;
  return (tokens.input ?? 0) + (tokens.output ?? 0) + (tokens.cacheRead ?? 0) + (tokens.cacheWrite ?? 0);
}

export function timestampList(branch) {
  return Object.values(branch?.timestamps ?? {}).filter((value) => Number.isFinite(value));
}

export function branchStartMs(branch) {
  const timestamps = branch?.timestamps ?? {};
  const candidates = [
    timestamps.forkStartMs,
    timestamps.createdMs,
    timestamps.readyMs,
    timestamps.promptStartMs,
    ...timestampList(branch),
  ].filter((value) => Number.isFinite(value));
  return candidates.length ? Math.min(...candidates) : NaN;
}

export function branchActivationMs(branch) {
  const timestamps = branch?.timestamps ?? {};
  return [timestamps.forkStartMs, timestamps.createdMs, timestamps.readyMs, timestamps.promptStartMs]
    .find((value) => Number.isFinite(value)) ?? branchStartMs(branch);
}

export function branchEndMs(branch) {
  const timestamps = branch?.timestamps ?? {};
  const candidates = [
    timestamps.verifyEndMs,
    timestamps.promptEndMs,
    timestamps.verifyStartMs,
    timestamps.promptStartMs,
    timestamps.forkReadyMs,
    timestamps.readyMs,
    ...timestampList(branch),
  ].filter((value) => Number.isFinite(value));
  return candidates.length ? Math.max(...candidates) : NaN;
}

function finiteSum(values) {
  const finite = values.filter((value) => Number.isFinite(value));
  return finite.length ? finite.reduce((sum, value) => sum + value, 0) : NaN;
}

function compareByIndex(a, b) {
  return a.branchIndex - b.branchIndex;
}

export function analyzeRun(run) {
  const branches = [...(run.branches ?? [])].sort(compareByIndex);
  const allTimes = branches.flatMap(timestampList);
  const manifestStart = Date.parse(run.startedAt);
  const earliestTelemetry = allTimes.length ? Math.min(...allTimes) : NaN;
  const startCandidates = [manifestStart, earliestTelemetry].filter(Number.isFinite);
  const startMs = startCandidates.length ? Math.min(...startCandidates) : 0;
  const latestTelemetry = allTimes.length ? Math.max(...allTimes) : NaN;
  const endMs = Number.isFinite(latestTelemetry) && latestTelemetry > startMs ? latestTelemetry : startMs + 1;

  const passingBranches = branches.filter((branch) => branch.verdict === "pass");
  const verifiedPassing = passingBranches
    .filter((branch) => Number.isFinite(branch.timestamps?.verifyEndMs))
    .sort((a, b) => a.timestamps.verifyEndMs - b.timestamps.verifyEndMs || a.branchIndex - b.branchIndex);
  const winner = verifiedPassing[0] ?? null;
  const firstVerifiedGreenMs = winner ? winner.timestamps.verifyEndMs : NaN;
  const wallClockToFirstGreenMs = winner ? firstVerifiedGreenMs - startMs : NaN;

  const totalVmSeconds = finiteSum(branches.map((branch) => branch.vmSeconds));
  const totalVmCostUsd = finiteSum(branches.map((branch) => branch.vmCostUsd));
  const totalTokens = finiteSum(branches.map((branch) => tokenTotal(branch.tokens)));
  const billableBranches = branches.filter((branch) => Number.isFinite(branch.vmCostUsd)).length;
  const passCount = passingBranches.length;
  const timeoutCount = branches.filter((branch) => branch.verdict === "timeout").length;
  const rejectedCount = branches.filter((branch) => branch.verdict === "rejected_test_tampering").length;
  const invalidCount = branches.filter((branch) => branch.verdict === "invalid_fork").length;
  const failCount = branches.filter((branch) => branch.verdict === "fail").length;
  const harnessErrorCount = branches.filter((branch) => branch.verdict === "harness_error").length;

  const events = [];
  for (const branch of branches) {
    const t = branch.timestamps ?? {};
    const add = (kind, timeMs, label, verdict = branch.verdict) => {
      if (Number.isFinite(timeMs)) events.push({ branch, kind, timeMs, label, verdict });
    };
    add("fork", t.forkReadyMs ?? t.createdMs, `B${branch.branchIndex} fork ready`);
    add("prompt", t.promptEndMs, `B${branch.branchIndex} agent finished`);
    add("verify", t.verifyEndMs, `B${branch.branchIndex} verdict`, branch.verdict);
  }
  events.sort((a, b) => a.timeMs - b.timeMs || a.branch.branchIndex - b.branch.branchIndex);

  return {
    run,
    branches,
    startMs,
    endMs,
    durationMs: endMs - startMs,
    winner,
    firstVerifiedGreenMs,
    wallClockToFirstGreenMs,
    passCount,
    failCount,
    timeoutCount,
    rejectedCount,
    invalidCount,
    harnessErrorCount,
    totalVmSeconds,
    totalVmCostUsd,
    totalTokens,
    billableBranches,
    costPerVerifiedGreenUsd: winner && Number.isFinite(totalVmCostUsd) ? totalVmCostUsd : NaN,
    tokensPerVerifiedGreen: winner && Number.isFinite(totalTokens) ? totalTokens : NaN,
    events,
  };
}

export function maxCostAcrossBranches(analysis) {
  const costs = analysis.branches.map((branch) => branch.vmCostUsd).filter(Number.isFinite);
  return costs.length ? Math.max(...costs) : 0;
}

export function matchingBaseline(run, runs) {
  return runs.find((candidate) => candidate !== run
    && candidate.task === run.task
    && candidate.arm === run.arm
    && candidate.rep === run.rep
    && candidate.branchFactor === 1) ?? runs.find((candidate) => candidate !== run
    && candidate.task === run.task
    && candidate.arm === run.arm
    && candidate.branchFactor === 1) ?? null;
}

export function comparisonRows(runs) {
  const rows = runs.map((run) => analyzeRun(run));
  const successful = rows.filter((row) => row.winner);
  const fastestTime = successful.length ? Math.min(...successful.map((row) => row.wallClockToFirstGreenMs)) : NaN;
  const cheapestCost = successful.length ? Math.min(...successful.map((row) => row.totalVmCostUsd).filter(Number.isFinite)) : NaN;
  const lowestTokens = successful.length ? Math.min(...successful.map((row) => row.totalTokens).filter(Number.isFinite)) : NaN;
  const maxDuration = Math.max(...rows.map((row) => row.durationMs), 1);

  return rows.map((row) => ({
    ...row,
    isFastest: row.winner && row.wallClockToFirstGreenMs === fastestTime,
    isCheapest: row.winner && Number.isFinite(row.totalVmCostUsd) && row.totalVmCostUsd === cheapestCost,
    isLowestTokens: row.winner && Number.isFinite(row.totalTokens) && row.totalTokens === lowestTokens,
    sharedDomainMs: maxDuration,
  })).sort((a, b) => a.run.branchFactor - b.run.branchFactor || a.run.rep - b.run.rep);
}
