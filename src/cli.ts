import { mkdir, readFile, readdir, stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import * as boatModule from "./boat.js";
import { estimateTokensCostUsd } from "./cost.js";
import {
  captureRemoteState,
  SafetyInvariantError,
  SandboxSafetyController,
  runExperiment,
} from "./orchestrator.js";
import { collectSandboxTokenUsage } from "./telemetry.js";
import { MACHINE_RATES_USD_PER_HOUR, SAFETY } from "./types.js";
import type { Arm, BranchRecord, TokenUsage, Verdict } from "./types.js";
import {
  createRunLogger,
  errorMessage,
  findRedactionFindings,
  generateRunId,
  listFilesRecursive,
  pathInside,
  redactString,
  sha256Hex,
  utcDay,
  withTempDir,
  withTimeout,
  writeJsonAtomic,
} from "./util.js";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const defaultDataDir = join(repoRoot, "data");
const defaultDocsDir = join(repoRoot, "docs");
const pilotTasks = ["cache-race", "perf-invariant", "dirty-migrate"] as const;
const pilotArms = ["diverse", "unguided"] as const;
const pilotFactors = [1, 2, 4] as const;
const pilotReps = [1, 2, 3] as const;

const usage = `forkatlas CLI

Usage:
  fk spike --yes
  fk run --task <name> --arm diverse|unguided --factor 1|2|4 --rep <n> --yes [--attempts <n>] [--machine-type <type>]
  fk matrix --profile pilot --yes
  fk kill <runId>
  fk inventory
  fk verify-data <runId>

Sandbox-creating commands print a worst-case VM estimate and require --yes.
`;

type CliValues = {
  yes?: boolean;
  task?: string;
  arm?: string;
  factor?: string;
  rep?: string;
  profile?: string;
  attempts?: string;
  machineType?: string;
  notes?: string;
  dataDir?: string;
  harness?: string;
  model?: string;
  help?: boolean;
};

function parseCli(argv: string[]): { command: string | undefined; positionals: string[]; values: CliValues } {
  const [command, ...rest] = argv;
  const parsed = parseArgs({
    args: rest,
    allowPositionals: true,
    strict: true,
    options: {
      yes: { type: "boolean", default: false },
      task: { type: "string" },
      arm: { type: "string" },
      factor: { type: "string" },
      rep: { type: "string" },
      profile: { type: "string" },
      attempts: { type: "string" },
      "machine-type": { type: "string" },
      notes: { type: "string" },
      "data-dir": { type: "string" },
      harness: { type: "string" },
      model: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  return {
    command,
    positionals: parsed.positionals,
    values: {
      yes: parsed.values.yes === true,
      ...(typeof parsed.values.task === "string" ? { task: parsed.values.task } : {}),
      ...(typeof parsed.values.arm === "string" ? { arm: parsed.values.arm } : {}),
      ...(typeof parsed.values.factor === "string" ? { factor: parsed.values.factor } : {}),
      ...(typeof parsed.values.rep === "string" ? { rep: parsed.values.rep } : {}),
      ...(typeof parsed.values.profile === "string" ? { profile: parsed.values.profile } : {}),
      ...(typeof parsed.values.attempts === "string" ? { attempts: parsed.values.attempts } : {}),
      ...(typeof parsed.values["machine-type"] === "string" ? { machineType: parsed.values["machine-type"] } : {}),
      ...(typeof parsed.values.notes === "string" ? { notes: parsed.values.notes } : {}),
      ...(typeof parsed.values["data-dir"] === "string" ? { dataDir: parsed.values["data-dir"] } : {}),
      ...(typeof parsed.values.harness === "string" ? { harness: parsed.values.harness } : {}),
      ...(typeof parsed.values.model === "string" ? { model: parsed.values.model } : {}),
      help: parsed.values.help === true,
    },
  };
}

type CostEstimate = {
  sandboxStarts: number;
  machineType: string;
  worstCaseVmSeconds: number;
  worstCaseVmCostUsd: number;
  notes: string[];
};

function machineRate(machineType: string): number {
  return MACHINE_RATES_USD_PER_HOUR[machineType] ?? Math.max(...Object.values(MACHINE_RATES_USD_PER_HOUR));
}

function requireKnownMachineType(machineType: string): void {
  if (MACHINE_RATES_USD_PER_HOUR[machineType] === undefined) {
    throw new Error(`unknown machine type ${machineType}; refusing because VM cost cannot be bounded`);
  }
}

function estimateVmCost(opts: { sandboxStarts: number; machineType: string; ttlSeconds?: number; notes?: string[] }): CostEstimate {
  const ttlSeconds = opts.ttlSeconds ?? SAFETY.forkTtlSeconds;
  const worstCaseVmSeconds = opts.sandboxStarts * ttlSeconds;
  const worstCaseVmCostUsd = (worstCaseVmSeconds * machineRate(opts.machineType)) / 3600;
  return {
    sandboxStarts: opts.sandboxStarts,
    machineType: opts.machineType,
    worstCaseVmSeconds,
    worstCaseVmCostUsd,
    notes: opts.notes ?? [],
  };
}

function estimateExperimentCost(branchFactor: number, machineType: string): CostEstimate {
  return estimateVmCost({
    sandboxStarts: 1 + branchFactor * 2,
    machineType,
    notes: [
      "upper bound uses full 1800s TTL for source, branch, and verification sandboxes",
      "token/API spend is enforced separately by the estimate-only token cost oracle in src/cost.ts",
    ],
  });
}

function printCostEstimate(estimate: CostEstimate): void {
  const hours = estimate.worstCaseVmSeconds / 3600;
  process.stderr.write(
    `Cost estimate: up to $${estimate.worstCaseVmCostUsd.toFixed(4)} VM spend ` +
      `(${estimate.sandboxStarts} starts, ${hours.toFixed(2)} machine-hours, type=${estimate.machineType}); token/API spend enforced separately.\n`,
  );
  for (const note of estimate.notes) process.stderr.write(`  - ${note}\n`);
}

function printZeroCostEstimate(): void {
  process.stderr.write("Cost estimate: $0.00; no sandboxes will be created.\n");
}

function requireYes(values: CliValues): void {
  if (values.yes !== true) throw new Error("refusing to create sandboxes without --yes");
}

function dataDirFrom(values: CliValues): string {
  return resolve(values.dataDir ?? defaultDataDir);
}

async function pathExists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

type ManifestScanEntry = {
  path: string;
  manifest: {
    runId?: string;
    task?: string;
    arm?: string;
    branchFactor?: number;
    rep?: number;
    startedAt?: string;
    vmCostUsd?: number;
    vmSeconds?: number;
    sourceTokens?: TokenUsage;
    sourceTokensAllocatedToBranches?: boolean;
    branches?: BranchRecord[];
  };
};

async function scanManifests(dataDir: string): Promise<ManifestScanEntry[]> {
  const runsDir = join(dataDir, "runs");
  if (!(await pathExists(runsDir))) return [];
  const output: ManifestScanEntry[] = [];
  for (const entry of await readdir(runsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifestPath = join(runsDir, entry.name, "manifest.json");
    try {
      output.push({ path: manifestPath, manifest: JSON.parse(await readFile(manifestPath, "utf8")) as ManifestScanEntry["manifest"] });
    } catch {
      // Partial or malformed runs are ignored for scheduling and surfaced by verify-data.
    }
  }
  return output;
}

function matrixKey(task: string, arm: string, branchFactor: number, rep: number): string {
  return `${task}|${arm}|${branchFactor}|${rep}`;
}

async function completedMatrixCells(dataDir: string): Promise<Set<string>> {
  const complete = new Set<string>();
  for (const { manifest } of await scanManifests(dataDir)) {
    if (
      typeof manifest.task !== "string" ||
      typeof manifest.arm !== "string" ||
      typeof manifest.branchFactor !== "number" ||
      typeof manifest.rep !== "number" ||
      !Array.isArray(manifest.branches)
    ) {
      continue;
    }
    const expectedRecords = manifest.branchFactor;
    const hasAllVerdicts = manifest.branches.length >= expectedRecords && manifest.branches.every((branch) => typeof branch.verdict === "string");
    if (hasAllVerdicts) complete.add(matrixKey(manifest.task, manifest.arm, manifest.branchFactor, manifest.rep));
  }
  return complete;
}

async function recordedVmSpendForUtcDay(dataDir: string, day: string): Promise<number> {
  let total = 0;
  for (const { manifest } of await scanManifests(dataDir)) {
    const manifestStartedMs = Date.parse(manifest.startedAt ?? "");
    if (typeof manifest.vmCostUsd === "number") {
      if (Number.isFinite(manifestStartedMs) && utcDay(manifestStartedMs) === day) total += manifest.vmCostUsd;
      continue;
    }
    for (const branch of manifest.branches ?? []) {
      if (typeof branch.vmCostUsd !== "number") continue;
      const timestamp = branch.timestamps.createdMs ?? branch.timestamps.forkStartMs ?? manifestStartedMs;
      if (!Number.isFinite(timestamp)) continue;
      if (utcDay(timestamp) === day) total += branch.vmCostUsd;
    }
  }
  return total;
}

async function assertVmBudget(dataDir: string, additionalWorstCaseUsd: number): Promise<number> {
  const spent = await recordedVmSpendForUtcDay(dataDir, utcDay());
  if (spent >= SAFETY.vmDailySpendCapUsd) {
    throw new Error(`daily VM spend cap already reached: $${spent.toFixed(4)} / $${SAFETY.vmDailySpendCapUsd}`);
  }
  if (spent + additionalWorstCaseUsd > SAFETY.vmDailySpendCapUsd) {
    throw new Error(
      `refusing start: recorded spend $${spent.toFixed(4)} plus worst-case estimate $${additionalWorstCaseUsd.toFixed(4)} exceeds daily cap $${SAFETY.vmDailySpendCapUsd}`,
    );
  }
  return spent;
}

type TokenSpendReport = {
  totalCostUsd: number;
  totalTokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  runsScanned: number;
  branchRecordsScanned: number;
  branchesWithTokens: number;
  branchesMissingTokens: number;
  scanErrors: string[];
};

function validTokenUsage(value: unknown): value is { input: number; output: number; cacheRead: number; cacheWrite: number } {
  if (!isObject(value)) return false;
  return ["input", "output", "cacheRead", "cacheWrite"].every((key) => typeof value[key] === "number" && Number.isFinite(value[key]));
}

async function recordedTokenSpend(dataDir: string): Promise<TokenSpendReport> {
  type RunTokenMeta = {
    model?: string;
    sourceTokens?: TokenUsage;
    sourceTokensAllocatedToBranches?: boolean;
    branchFactor?: number;
  };
  const runMeta = new Map<string, RunTokenMeta>();
  const manifests = await scanManifests(dataDir);
  for (const { manifest } of manifests) {
    if (typeof manifest.runId !== "string") continue;
    const model = (manifest as { model?: unknown }).model;
    runMeta.set(manifest.runId, {
      ...(typeof model === "string" ? { model } : {}),
      ...(validTokenUsage(manifest.sourceTokens) ? { sourceTokens: manifest.sourceTokens } : {}),
      ...(typeof manifest.sourceTokensAllocatedToBranches === "boolean" ? { sourceTokensAllocatedToBranches: manifest.sourceTokensAllocatedToBranches } : {}),
      ...(typeof manifest.branchFactor === "number" ? { branchFactor: manifest.branchFactor } : {}),
    });
  }

  const report: TokenSpendReport = {
    totalCostUsd: 0,
    totalTokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    runsScanned: manifests.length,
    branchRecordsScanned: 0,
    branchesWithTokens: 0,
    branchesMissingTokens: 0,
    scanErrors: [],
  };
  const addTokens = (tokens: TokenUsage, weight: number): void => {
    report.totalTokens.input += tokens.input * weight;
    report.totalTokens.output += tokens.output * weight;
    report.totalTokens.cacheRead += tokens.cacheRead * weight;
    report.totalTokens.cacheWrite += tokens.cacheWrite * weight;
  };
  const coveredBranchesByRun = new Map<string, number>();
  const runsDir = join(dataDir, "runs");
  if (!(await pathExists(runsDir))) return report;
  const files = await listFilesRecursive(runsDir).catch((error: unknown) => {
    report.scanErrors.push(`run data scan failed: ${errorMessage(error)}`);
    return [];
  });
  for (const file of files) {
    if (!file.includes(`${sep}branches${sep}`) || !file.endsWith(".json")) continue;
    try {
      const branch = JSON.parse(await readFile(file, "utf8")) as BranchRecord;
      report.branchRecordsScanned += 1;
      if (!validTokenUsage(branch.tokens)) {
        if (typeof branch.sandboxId === "string" && branch.sandboxId.length > 0) report.branchesMissingTokens += 1;
        continue;
      }
      report.branchesWithTokens += 1;
      coveredBranchesByRun.set(branch.runId, (coveredBranchesByRun.get(branch.runId) ?? 0) + 1);
      addTokens(branch.tokens, 1);
      report.totalCostUsd += estimateTokensCostUsd(branch.tokens, runMeta.get(branch.runId)?.model ?? "unknown-model");
    } catch (error) {
      report.scanErrors.push(`${file}: ${errorMessage(error)}`);
    }
  }

  // Branch token fields normally contain a 1/branchFactor share of the
  // source/prime usage. Add only the source share not represented in branch
  // records; if allocation never happened, add the full source usage once.
  for (const [runId, meta] of runMeta) {
    if (!meta.sourceTokens || !meta.branchFactor || meta.branchFactor < 1) continue;
    const covered = Math.min(coveredBranchesByRun.get(runId) ?? 0, meta.branchFactor);
    const missingWeight = meta.sourceTokensAllocatedToBranches === true
      ? (meta.branchFactor - covered) / meta.branchFactor
      : 1;
    if (missingWeight <= 0) continue;
    const missingSourceTokens: TokenUsage = {
      input: meta.sourceTokens.input * missingWeight,
      output: meta.sourceTokens.output * missingWeight,
      cacheRead: meta.sourceTokens.cacheRead * missingWeight,
      cacheWrite: meta.sourceTokens.cacheWrite * missingWeight,
    };
    addTokens(meta.sourceTokens, missingWeight);
    report.totalCostUsd += estimateTokensCostUsd(missingSourceTokens, meta.model ?? "unknown-model");
  }
  return report;
}

function printTokenSpendReport(prefix: string, report: TokenSpendReport): void {
  process.stderr.write(
    `${prefix}: estimated token spend $${report.totalCostUsd.toFixed(4)} ` +
      `(abort at $${SAFETY.tokenAbortThresholdUsd}, hard ceiling $${SAFETY.tokenTotalCeilingUsd}; ` +
      `${report.branchesWithTokens}/${report.branchRecordsScanned} branch records have token usage).\n`,
  );
  for (const error of report.scanErrors) process.stderr.write(`  - token ledger scan warning: ${error}\n`);
}

async function assertTokenBudget(dataDir: string): Promise<TokenSpendReport> {
  const report = await recordedTokenSpend(dataDir);
  printTokenSpendReport("token budget oracle", report);
  if (report.scanErrors.length > 0) {
    throw new Error("refusing start: token spend ledger could not be scanned completely");
  }
  if (report.branchesMissingTokens > 0) {
    throw new Error(
      `refusing start: ${report.branchesMissingTokens} existing branch record(s) with sandboxes lack token usage; token spend cannot be proven under the hard cap`,
    );
  }
  if (report.totalCostUsd >= SAFETY.tokenAbortThresholdUsd) {
    throw new Error(
      `refusing start: estimated token spend $${report.totalCostUsd.toFixed(4)} has reached the abort-and-report threshold $${SAFETY.tokenAbortThresholdUsd} (hard ceiling $${SAFETY.tokenTotalCeilingUsd})`,
    );
  }
  return report;
}

function parsePositiveInt(value: string | undefined, name: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) throw new Error(`${name} must be a positive integer`);
  return parsed;
}

async function commandRun(values: CliValues): Promise<void> {
  if (!values.task) throw new Error("run requires --task <name>");
  if (values.arm !== "diverse" && values.arm !== "unguided") throw new Error("run requires --arm diverse|unguided");
  const branchFactor = parsePositiveInt(values.factor, "--factor");
  if (![1, 2, 4].includes(branchFactor)) throw new Error("--factor must be 1, 2, or 4");
  const rep = parsePositiveInt(values.rep, "--rep");
  const machineType = values.machineType ?? "default";
  requireKnownMachineType(machineType);
  const estimate = estimateExperimentCost(branchFactor, machineType);
  printCostEstimate(estimate);
  requireYes(values);
  const dataDir = dataDirFrom(values);
  await assertVmBudget(dataDir, estimate.worstCaseVmCostUsd);
  await assertTokenBudget(dataDir);

  const manifest = await runExperiment({
    fixtureDir: join(repoRoot, "fixtures", values.task),
    task: values.task,
    arm: values.arm as Arm,
    branchFactor: branchFactor as 1 | 2 | 4,
    rep,
    dataDir,
    machineType,
    harness: typeof values.harness === "string" ? values.harness : "claude-code",
    model: typeof values.model === "string" ? values.model : "haiku",
    ...(values.attempts !== undefined ? { attemptBudget: parsePositiveInt(values.attempts, "--attempts") } : {}),
    ...(values.notes !== undefined ? { operatorNotes: values.notes } : {}),
  });
  const tokenSpendAfter = await recordedTokenSpend(dataDir);
  printTokenSpendReport("post-run token cost oracle", tokenSpendAfter);
  if (tokenSpendAfter.totalCostUsd >= SAFETY.tokenAbortThresholdUsd) {
    process.stderr.write("token abort-and-report threshold reached; no further experiment runs will start\n");
  }
  console.log(JSON.stringify({
    runId: manifest.runId,
    manifestPath: join(dataDir, "runs", manifest.runId, "manifest.json"),
    verdicts: manifest.branches.map((branch) => ({ branchIndex: branch.branchIndex, verdict: branch.verdict })),
    estimatedTokenSpendTotalUsd: tokenSpendAfter.totalCostUsd,
  }, null, 2));
}

type MatrixCell = {
  task: string;
  arm: Arm;
  branchFactor: 1 | 2 | 4;
  rep: number;
};

function pilotMatrixCells(): MatrixCell[] {
  const cells: MatrixCell[] = [];
  for (const task of pilotTasks) {
    for (const arm of pilotArms) {
      for (const branchFactor of pilotFactors) {
        for (const rep of pilotReps) {
          cells.push({ task, arm, branchFactor, rep });
        }
      }
    }
  }
  return cells;
}

async function commandMatrix(values: CliValues): Promise<void> {
  if ((values.profile ?? "") !== "pilot") throw new Error("matrix requires --profile pilot");
  const dataDir = dataDirFrom(values);
  const machineType = values.machineType ?? "default";
  requireKnownMachineType(machineType);
  const fullProfileEstimate: CostEstimate = {
    sandboxStarts: 0,
    machineType,
    worstCaseVmSeconds: 0,
    worstCaseVmCostUsd: 0,
    notes: ["full-profile upper bound printed before resume-state scanning; token spend enforced separately"],
  };
  for (const cell of pilotMatrixCells()) {
    const estimate = estimateExperimentCost(cell.branchFactor, machineType);
    fullProfileEstimate.sandboxStarts += estimate.sandboxStarts;
    fullProfileEstimate.worstCaseVmSeconds += estimate.worstCaseVmSeconds;
    fullProfileEstimate.worstCaseVmCostUsd += estimate.worstCaseVmCostUsd;
  }
  printCostEstimate(fullProfileEstimate);
  const completed = await completedMatrixCells(dataDir);
  const pending = pilotMatrixCells().filter((cell) => !completed.has(matrixKey(cell.task, cell.arm, cell.branchFactor, cell.rep)));
  const aggregate: CostEstimate = {
    sandboxStarts: 0,
    machineType,
    worstCaseVmSeconds: 0,
    worstCaseVmCostUsd: 0,
    notes: [
      `${pending.length} pending matrix cells; completed cells are skipped`,
      "matrix stops when the daily start or VM budget cap is reached and is resumable on the next run",
      "token/API spend is enforced separately by the estimate-only token cost oracle in src/cost.ts",
    ],
  };
  for (const cell of pending) {
    const estimate = estimateExperimentCost(cell.branchFactor, machineType);
    aggregate.sandboxStarts += estimate.sandboxStarts;
    aggregate.worstCaseVmSeconds += estimate.worstCaseVmSeconds;
    aggregate.worstCaseVmCostUsd += estimate.worstCaseVmCostUsd;
  }
  printCostEstimate(aggregate);
  requireYes(values);

  const failures: string[] = [];
  const completedNow: string[] = [];
  let stoppedForBudget = false;
  for (const cell of pending) {
    const estimate = estimateExperimentCost(cell.branchFactor, machineType);
    try {
      await assertVmBudget(dataDir, estimate.worstCaseVmCostUsd);
      await assertTokenBudget(dataDir);
    } catch (error) {
      process.stderr.write(`matrix stopping for budget: ${errorMessage(error)}\n`);
      stoppedForBudget = true;
      break;
    }
    process.stderr.write(`matrix cell start: ${cell.task} ${cell.arm} factor=${cell.branchFactor} rep=${cell.rep}\n`);
    try {
      await runExperiment({
        fixtureDir: join(repoRoot, "fixtures", cell.task),
        task: cell.task,
        arm: cell.arm,
        branchFactor: cell.branchFactor,
        rep: cell.rep,
        dataDir,
        machineType,
        attemptBudget: cell.branchFactor === 1 ? Math.max(...pilotFactors) : cell.branchFactor,
        ...(values.notes !== undefined ? { operatorNotes: values.notes } : {}),
      });
      completedNow.push(matrixKey(cell.task, cell.arm, cell.branchFactor, cell.rep));
      const tokenSpendAfter = await recordedTokenSpend(dataDir);
      printTokenSpendReport("post-cell token cost oracle", tokenSpendAfter);
      if (tokenSpendAfter.totalCostUsd >= SAFETY.tokenAbortThresholdUsd) {
        process.stderr.write("matrix stopping: token abort-and-report threshold reached\n");
        stoppedForBudget = true;
        break;
      }
    } catch (error) {
      failures.push(`${matrixKey(cell.task, cell.arm, cell.branchFactor, cell.rep)}: ${errorMessage(error)}`);
      const message = errorMessage(error);
      if (
        (error instanceof SafetyInvariantError && message.includes("daily sandbox start cap")) ||
        message.includes("sandbox starts already recorded") ||
        message.includes("forkatlas safety cap")
      ) {
        process.stderr.write("matrix stopping at daily sandbox start cap; rerun after UTC day rollover\n");
        stoppedForBudget = true;
        break;
      }
    }
  }

  console.log(JSON.stringify({
    profile: "pilot",
    pendingAtStart: pending.length,
    completedNow: completedNow.length,
    failures,
    stoppedForBudget,
  }, null, 2));
  if (failures.length > 0) throw new Error(`matrix completed with ${failures.length} failed cell(s)`);
}

async function commandKill(positionals: string[]): Promise<void> {
  printZeroCostEstimate();
  const runId = positionals[0];
  if (!runId) throw new Error("kill requires <runId>");
  const sandboxes = await boatModule.listByLabel({ run: runId });
  const results = await Promise.allSettled(sandboxes.map(async (sandbox) => boatModule.stop(sandbox.id)));
  const failures = results
    .map((result, index) => ({ result, sandbox: sandboxes[index] }))
    .filter((entry) => entry.result.status === "rejected")
    .map((entry) => `${entry.sandbox?.id ?? "unknown"}: ${errorMessage((entry.result as PromiseRejectedResult).reason)}`);
  console.log(JSON.stringify({ runId, matched: sandboxes.length, stopped: sandboxes.length - failures.length, failures }, null, 2));
  if (failures.length > 0) throw new Error(`kill switch had ${failures.length} stop failure(s)`);
}

async function localCostEstimatesBySandbox(dataDir: string): Promise<Map<string, number>> {
  const costs = new Map<string, number>();
  const runsDir = join(dataDir, "runs");
  if (!(await pathExists(runsDir))) return costs;
  const files = await listFilesRecursive(runsDir).catch(() => []);
  const nowMs = Date.now();
  for (const file of files) {
    if (!file.includes(`${sep}branches${sep}`) || !file.endsWith(".json")) continue;
    try {
      const branch = JSON.parse(await readFile(file, "utf8")) as BranchRecord;
      if (!branch.sandboxId) continue;
      let cost = 0;
      if (typeof branch.vmCostUsd === "number") {
        cost = branch.vmCostUsd;
      } else if (typeof branch.timestamps.createdMs === "number") {
        const seconds = Math.max(0, nowMs - branch.timestamps.createdMs) / 1000;
        cost = (seconds * machineRate(branch.machineType)) / 3600;
      }
      costs.set(branch.sandboxId, Math.max(costs.get(branch.sandboxId) ?? 0, cost));
    } catch {
      // Ignore partial progressive writes for inventory.
    }
  }
  return costs;
}

async function commandInventory(values: CliValues): Promise<void> {
  printZeroCostEstimate();
  const dataDir = dataDirFrom(values);
  const localCosts = await localCostEstimatesBySandbox(dataDir);
  const tokenSpend = await recordedTokenSpend(dataDir);
  const sandboxes = await boatModule.listByLabel({ forkatlas: "true" });
  const rows = await Promise.all(sandboxes.map(async (sandbox) => {
    let status = "unknown";
    try {
      status = await boatModule.getStatus(sandbox.id);
    } catch (error) {
      status = `unknown (${errorMessage(error)})`;
    }
    return {
      sandboxId: sandbox.id,
      machineType: sandbox.machineType,
      status,
      localCostEstimateUsd: localCosts.get(sandbox.id) ?? null,
      costAccuracy: "local progressive/final records only; live machine-time oracle is not exposed by src/boat.ts",
    };
  }));
  console.log(JSON.stringify({
    count: rows.length,
    sandboxes: rows,
    tokenSpend: {
      estimatedCostUsd: tokenSpend.totalCostUsd,
      tokens: tokenSpend.totalTokens,
      branchesWithTokens: tokenSpend.branchesWithTokens,
      branchRecordsScanned: tokenSpend.branchRecordsScanned,
      scanErrors: tokenSpend.scanErrors,
      pricingAccuracy: "estimate-only static model price table in src/cost.ts; unknown models use conservative fallback prices",
    },
  }, null, 2));
}

type VerifyDataReport = {
  runId: string;
  ok: boolean;
  errors: string[];
  warnings: string[];
  filesScanned: number;
  branchesScanned: number;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function verifyRunData(dataDir: string, runId: string): Promise<VerifyDataReport> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const runDir = join(dataDir, "runs", runId);
  if (!(await pathExists(runDir))) {
    return { runId, ok: false, errors: [`run directory not found: ${runDir}`], warnings, filesScanned: 0, branchesScanned: 0 };
  }
  const files = await listFilesRecursive(runDir);
  for (const file of files) {
    const contents = await readFile(file, "utf8").catch(() => "");
    for (const finding of findRedactionFindings(contents)) {
      errors.push(`${file}: possible unredacted ${finding.pattern} (${finding.count} occurrence(s))`);
    }
  }

  const manifestPath = join(runDir, "manifest.json");
  let manifest: Record<string, unknown> | undefined;
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Record<string, unknown>;
    for (const key of ["runId", "task", "arm", "branchFactor", "rep", "harness", "forkatlasGitSha", "fixtureVersion", "startedAt", "branches"]) {
      if (manifest[key] === undefined) errors.push(`manifest.json missing required field ${key}`);
    }
  } catch (error) {
    errors.push(`manifest.json unreadable: ${errorMessage(error)}`);
  }

  const branchesDir = join(runDir, "branches");
  const branchFiles = (await pathExists(branchesDir))
    ? (await readdir(branchesDir)).filter((name) => name.endsWith(".json")).sort()
    : [];
  const verdicts = new Set<Verdict>(["pass", "fail", "rejected_test_tampering", "invalid_fork", "timeout", "harness_error"]);
  const requiredBranchFields = [
    "runId",
    "task",
    "arm",
    "branchFactor",
    "branchIndex",
    "rep",
    "strategy",
    "sandboxId",
    "conversationId",
    "machineType",
    "timestamps",
    "vmSeconds",
    "vmCostUsd",
    "tokens",
    "initialHashMatch",
    "patchStat",
    "verdict",
    "verifyDetail",
    "eventsPath",
  ];
  for (const fileName of branchFiles) {
    const filePath = join(branchesDir, fileName);
    try {
      const branch = JSON.parse(await readFile(filePath, "utf8")) as Record<string, unknown>;
      for (const key of requiredBranchFields) {
        if (branch[key] === undefined) errors.push(`branches/${fileName} missing required field ${key}`);
      }
      const verdict = branch.verdict;
      if (typeof verdict !== "string" || !verdicts.has(verdict as Verdict)) {
        errors.push(`branches/${fileName} has invalid verdict ${String(verdict)}`);
      }
      if (!isObject(branch.timestamps)) errors.push(`branches/${fileName} timestamps is not an object`);
      if (!isObject(branch.tokens)) errors.push(`branches/${fileName} tokens is not an object`);
      if (!isObject(branch.patchStat)) errors.push(`branches/${fileName} patchStat is not an object`);
      const eventsPath = branch.eventsPath;
      if (typeof eventsPath === "string") {
        const absoluteEvents = resolve(runDir, eventsPath);
        if (!pathInside(runDir, absoluteEvents)) {
          errors.push(`branches/${fileName} eventsPath escapes run directory`);
        } else if (!(await pathExists(absoluteEvents))) {
          errors.push(`branches/${fileName} eventsPath does not exist: ${eventsPath}`);
        }
      }
    } catch (error) {
      errors.push(`branches/${fileName} unreadable: ${errorMessage(error)}`);
    }
  }

  if (manifest && Array.isArray(manifest.branches) && manifest.branches.length !== branchFiles.length) {
    warnings.push(`manifest branch count ${manifest.branches.length} differs from branches/*.json count ${branchFiles.length}`);
  }

  return {
    runId,
    ok: errors.length === 0,
    errors,
    warnings,
    filesScanned: files.length,
    branchesScanned: branchFiles.length,
  };
}

async function commandVerifyData(positionals: string[], values: CliValues): Promise<void> {
  printZeroCostEstimate();
  const runId = positionals[0];
  if (!runId) throw new Error("verify-data requires <runId>");
  const report = await verifyRunData(dataDirFrom(values), runId);
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) throw new Error("run data verification failed");
}

async function downloadEventsToString(sandboxId: string): Promise<string> {
  return withTempDir("forkatlas-spike-events-", async (temporaryDir) => {
    const eventsPath = join(temporaryDir, "events.ndjson");
    await boatModule.downloadEvents(sandboxId, eventsPath);
    return redactString(await readFile(eventsPath, "utf8").catch(() => ""));
  });
}

type SpikeResult = {
  runId: string;
  checkedAt: string;
  go: boolean;
  checks: {
    conversationResumeWorked: boolean;
    eventsSeparate: boolean;
    initialHashMatch: boolean;
    tokenAttributionPresent: boolean;
    teardownClean: boolean;
  };
  details: Record<string, unknown>;
  error?: string;
};

async function commandSpike(values: CliValues): Promise<void> {
  const estimate = estimateVmCost({
    sandboxStarts: 3,
    machineType: "small",
    notes: ["spike uses one small source plus two small forks; hard budget guard is $1"],
  });
  printCostEstimate(estimate);
  if (estimate.worstCaseVmCostUsd > 1) {
    throw new Error(`spike hard budget guard: estimate $${estimate.worstCaseVmCostUsd.toFixed(4)} exceeds $1`);
  }
  requireYes(values);

  const runId = generateRunId();
  const dataDir = dataDirFrom(values);
  const runDir = join(dataDir, "runs", runId);
  await mkdir(runDir, { recursive: true });
  const logger = await createRunLogger(runDir, runId);
  const control = new SandboxSafetyController({ boat: boatModule, dataDir, runId, logger });
  const result: SpikeResult = {
    runId,
    checkedAt: new Date().toISOString(),
    go: false,
    checks: {
      conversationResumeWorked: false,
      eventsSeparate: false,
      initialHashMatch: false,
      tokenAttributionPresent: false,
      teardownClean: false,
    },
    details: {},
  };
  let teardownErrors: string[] = [];

  try {
    const source = await control.create({
      machineType: "small",
      ttlSeconds: SAFETY.forkTtlSeconds,
      labels: { role: "spike-source", branch: "source" },
    });
    await control.waitReady(source.id, 120_000);
    const appDir = "/home/user/workspace/spike-app";
    const init = await boatModule.exec(
      source.id,
      "mkdir -p /home/user/workspace/spike-app && cd /home/user/workspace/spike-app && printf 'spike\\n' > README.md && git init -q && git config user.email forkatlas@example.invalid && git config user.name forkatlas && git add -A && git commit -q --no-verify -m spike-baseline",
      { timeoutMs: 60_000 },
    );
    if (init.exitCode !== 0) throw new Error(`spike git initialization failed: ${init.stderr || init.stdout}`);

    const prime = await boatModule.prompt({
      sandboxId: source.id,
      text: "Reply with exactly READY and nothing else.",
      newConversation: true,
      timeoutMs: 120_000,
    });
    if (prime.status !== "finished") throw new Error(`spike prime prompt did not finish: ${prime.status}`);
    const sourceState = await captureRemoteState({ boat: boatModule, sandboxId: source.id, remoteAppDir: appDir });
    await control.stop(source.id);

    const forkOne = await control.fork({
      sourceSandboxId: source.id,
      idempotencyKey: `${runId}-1-1`,
      ttlSeconds: SAFETY.forkTtlSeconds,
      labels: { role: "spike-branch", branch: "1" },
      machineType: "small",
    });
    const forkTwo = await control.fork({
      sourceSandboxId: source.id,
      idempotencyKey: `${runId}-2-1`,
      ttlSeconds: SAFETY.forkTtlSeconds,
      labels: { role: "spike-branch", branch: "2" },
      machineType: "small",
    });
    await Promise.all([control.waitReady(forkOne.id, 120_000), control.waitReady(forkTwo.id, 120_000)]);
    const [stateOne, stateTwo] = await Promise.all([
      captureRemoteState({ boat: boatModule, sandboxId: forkOne.id, remoteAppDir: appDir }),
      captureRemoteState({ boat: boatModule, sandboxId: forkTwo.id, remoteAppDir: appDir }),
    ]);
    const stateMatches = [stateOne, stateTwo].map((state) => (
      state.gitSha === sourceState.gitSha &&
      state.treeHash === sourceState.treeHash &&
      state.serviceManifestHash === sourceState.serviceManifestHash
    ));
    result.checks.initialHashMatch = stateMatches.every(Boolean);

    const promptOne = withTimeout(boatModule.prompt({
      sandboxId: forkOne.id,
      conversationId: prime.conversationId,
      text: "Reply with exactly ALPHA and nothing else.",
      timeoutMs: 120_000,
    }), 150_000, "spike fork one prompt");
    const promptTwo = withTimeout(boatModule.prompt({
      sandboxId: forkTwo.id,
      conversationId: prime.conversationId,
      text: "Reply with exactly BETA and nothing else.",
      timeoutMs: 120_000,
    }), 150_000, "spike fork two prompt");
    const [promptResultOne, promptResultTwo] = await Promise.all([promptOne, promptTwo]);
    result.checks.conversationResumeWorked = promptResultOne.status === "finished" && promptResultTwo.status === "finished";

    await Promise.allSettled([control.stop(forkOne.id), control.stop(forkTwo.id)]);
    const [eventsOne, eventsTwo] = await Promise.all([
      downloadEventsToString(forkOne.id),
      downloadEventsToString(forkTwo.id),
    ]);
    const lowerOne = eventsOne.toLowerCase();
    const lowerTwo = eventsTwo.toLowerCase();
    result.checks.eventsSeparate = eventsOne.length > 0 && eventsTwo.length > 0 && eventsOne !== eventsTwo &&
      lowerOne.includes("alpha") && !lowerOne.includes("beta") &&
      lowerTwo.includes("beta") && !lowerTwo.includes("alpha");

    const usageStart = Date.now() - 60_000;
    const [usageOne, usageTwo] = await Promise.all([
      collectSandboxTokenUsage(boatModule, forkOne.id, usageStart, Date.now()),
      collectSandboxTokenUsage(boatModule, forkTwo.id, usageStart, Date.now()),
    ]);
    const totalOne = usageOne.input + usageOne.output + usageOne.cacheRead + usageOne.cacheWrite;
    const totalTwo = usageTwo.input + usageTwo.output + usageTwo.cacheRead + usageTwo.cacheWrite;
    result.checks.tokenAttributionPresent = totalOne > 0 && totalTwo > 0;
    result.details = {
      stateMatches,
      conversationId: prime.conversationId,
      promptStatuses: [promptResultOne.status, promptResultTwo.status],
      eventSha256: [sha256Hex(eventsOne), sha256Hex(eventsTwo)],
      tokenTotals: [totalOne, totalTwo],
      forkIds: [forkOne.id, forkTwo.id],
    };
  } catch (error) {
    result.error = errorMessage(error);
  } finally {
    teardownErrors = await control.teardown();
    control.deactivate();
    result.checks.teardownClean = teardownErrors.length === 0;
    if (teardownErrors.length > 0) result.details.teardownErrors = teardownErrors;
    result.go = Object.values(result.checks).every(Boolean) && result.error === undefined;
    await mkdir(defaultDocsDir, { recursive: true });
    await writeJsonAtomic(join(defaultDocsDir, "spike-result.json"), result);
    await logger.flush().catch(() => undefined);
  }

  process.stdout.write(`${result.go ? "go" : "no-go"}: spike result written to docs/spike-result.json\n`);
  if (!result.go) throw new Error("fork-fidelity spike failed; see docs/spike-result.json");
}

async function main(): Promise<void> {
  const { command, positionals, values } = parseCli(process.argv.slice(2));
  if (!command || values.help === true) {
    process.stdout.write(usage);
    return;
  }
  if (command === "spike") {
    await commandSpike(values);
  } else if (command === "run") {
    await commandRun(values);
  } else if (command === "matrix") {
    await commandMatrix(values);
  } else if (command === "kill") {
    await commandKill(positionals);
  } else if (command === "inventory") {
    await commandInventory(values);
  } else if (command === "verify-data") {
    await commandVerifyData(positionals, values);
  } else {
    throw new Error(`unknown command ${command}\n\n${usage}`);
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`fk: error: ${errorMessage(error)}\n`);
  process.exitCode = 1;
});
