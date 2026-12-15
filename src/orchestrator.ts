import { execFile } from "node:child_process";
import { cp, mkdir, readFile, readdir, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import * as boatModule from "./boat.js";
import type { ExecResult, PromptResult, SandboxHandle } from "./boat.js";
import { collectBranchTelemetry, collectSandboxTokenUsage, computeLifecycleUsage, writeBranchRecord } from "./telemetry.js";
import type { BranchTelemetry, LifecycleSample } from "./telemetry.js";
import { MACHINE_RATES_USD_PER_HOUR, SAFETY } from "./types.js";
import type { Arm, BranchRecord, FixtureDef, PatchStat, RunManifest, TokenUsage } from "./types.js";
import {
  createRunLogger,
  errorMessage,
  generateRunId,
  hashFileTree,
  shellQuote,
  sleep,
  truncateText,
  updateJsonFileAtomic,
  utcDay,
  withTempDir,
  withTimeout,
  writeJsonAtomic,
  TimeoutError,
} from "./util.js";
import type { StructuredLogger } from "./util.js";
import { isProtectedPatchPath, verifyBranch } from "./verify.js";

export type BoatApi = typeof boatModule;

export const REMOTE_FIXTURE_DIR = "/home/user/workspace";
export const REMOTE_APP_DIR = `${REMOTE_FIXTURE_DIR}/app`;
export const REMOTE_SERVICE_MANIFEST_PATH = `${REMOTE_FIXTURE_DIR}/service-manifest.json`;

const orchestratorRepoRoot = fileURLToPath(new URL("..", import.meta.url));

export class SafetyInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SafetyInvariantError";
  }
}

export class BaselineReproductionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BaselineReproductionError";
  }
}

export type SandboxControl = {
  create(opts: {
    machineType?: string;
    ttlSeconds: number;
    labels: Record<string, string>;
    env?: Record<string, string>;
  }): Promise<SandboxHandle>;
  fork(opts: {
    sourceSandboxId: string;
    idempotencyKey: string;
    ttlSeconds: number;
    labels: Record<string, string>;
    machineType?: string;
  }): Promise<SandboxHandle>;
  waitReady(sandboxId: string, timeoutMs?: number): Promise<number>;
  stop(sandboxId: string): Promise<void>;
  delete(sandboxId: string): Promise<void>;
};

type SleepFn = (ms: number) => Promise<void>;

type TrackedSandbox = LifecycleSample & {
  running: boolean;
  labels: Record<string, string>;
};

type StartLedger = {
  version: 1;
  starts: {
    dayUtc: string;
    atMs: number;
    kind: "create" | "fork";
    runId: string;
    idempotencyKey?: string;
  }[];
};

const activeSafetyControllers = new Set<SandboxSafetyController>();
let signalHandlersInstalled = false;
let signalHandling = false;

function installSignalHandlers(): void {
  if (signalHandlersInstalled) return;
  signalHandlersInstalled = true;
  const handler = (signal: "SIGINT" | "SIGTERM"): void => {
    if (signalHandling) return;
    signalHandling = true;
    void (async () => {
      process.stderr.write(`forkatlas: ${signal} received; best-effort stopping active run sandboxes\n`);
      const stops = [...activeSafetyControllers].map(async (controller) => {
        await withTimeout(controller.emergencyStopAll(), 10_000, "emergency sandbox stop").catch(() => undefined);
      });
      await Promise.allSettled(stops);
      process.exit(signal === "SIGINT" ? 130 : 143);
    })();
  };
  process.on("SIGINT", handler);
  process.on("SIGTERM", handler);
}

function validateMachineType(machineType: string | undefined): void {
  if (machineType !== undefined && MACHINE_RATES_USD_PER_HOUR[machineType] === undefined) {
    throw new SafetyInvariantError(`unknown machine type ${machineType}; refusing start because VM cost cannot be bounded`);
  }
}

export class SandboxSafetyController implements SandboxControl {
  readonly runId: string;
  private readonly boat: BoatApi;
  private readonly dataDir: string;
  private readonly now: () => number;
  private readonly sleepFn: SleepFn;
  private readonly logger?: StructuredLogger;
  private readonly maxConcurrent: number;
  private readonly sandboxes = new Map<string, TrackedSandbox>();
  private readonly capacityWaiters = new Set<() => void>();
  private runningCount = 0;
  private startQueue: Promise<void> = Promise.resolve();

  constructor(opts: {
    boat: BoatApi;
    dataDir: string;
    runId: string;
    logger?: StructuredLogger;
    now?: () => number;
    sleepFn?: SleepFn;
    maxConcurrent?: number;
    installSignalHandlers?: boolean;
  }) {
    this.boat = opts.boat;
    this.dataDir = opts.dataDir;
    this.runId = opts.runId;
    this.now = opts.now ?? Date.now;
    this.sleepFn = opts.sleepFn ?? sleep;
    this.maxConcurrent = opts.maxConcurrent ?? SAFETY.maxConcurrentSandboxes;
    if (opts.logger) this.logger = opts.logger;
    if (!Number.isInteger(this.maxConcurrent) || this.maxConcurrent < 1 || this.maxConcurrent > SAFETY.maxConcurrentSandboxes) {
      throw new SafetyInvariantError(`concurrency cap must be an integer in 1..${SAFETY.maxConcurrentSandboxes}`);
    }
    if (opts.installSignalHandlers !== false) installSignalHandlers();
    activeSafetyControllers.add(this);
  }

  deactivate(): void {
    activeSafetyControllers.delete(this);
  }

  private async withStartLock<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.startQueue;
    let release!: () => void;
    this.startQueue = new Promise<void>((resolvePromise) => {
      release = resolvePromise;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private notifyCapacity(): void {
    const waiters = [...this.capacityWaiters];
    this.capacityWaiters.clear();
    for (const wake of waiters) wake();
  }

  private async reconcileExternallyStoppedSandboxes(): Promise<void> {
    if (this.runningCount < this.maxConcurrent) return;
    const running = [...this.sandboxes.values()].filter((record) => record.running);
    await Promise.all(running.map(async (record) => {
      try {
        const status = (await this.boat.getStatus(record.sandboxId)).toLowerCase();
        if (status === "stopped" || status === "deleted" || status === "archived") {
          record.stoppedMs = record.stoppedMs ?? this.now();
          this.releaseCapacity(record);
        }
      } catch {
        // A status failure is inconclusive; keep the conservative reservation.
      }
    }));
  }

  private async waitForCapacity(): Promise<void> {
    while (this.runningCount >= this.maxConcurrent) {
      await this.reconcileExternallyStoppedSandboxes();
      if (this.runningCount < this.maxConcurrent) continue;
      let wake!: () => void;
      const awakened = new Promise<void>((resolvePromise) => {
        wake = (): void => resolvePromise();
      });
      this.capacityWaiters.add(wake);
      if (this.runningCount < this.maxConcurrent) {
        this.capacityWaiters.delete(wake);
        continue;
      }
      const pollAgain = this.sleepFn(1_000);
      await Promise.race([awakened, pollAgain]);
      this.capacityWaiters.delete(wake);
    }
  }

  private async reserveDailyStart(
    kind: "create" | "fork",
    idempotencyKey?: string,
  ): Promise<{ scheduledAtMs: number }> {
    const requestedAtMs = this.now();
    const day = utcDay(requestedAtMs);
    const ledgerPath = join(this.dataDir, "safety", "sandbox-starts.json");
    const initial: StartLedger = { version: 1, starts: [] };
    let scheduledAtMs = requestedAtMs;
    await updateJsonFileAtomic<StartLedger>(ledgerPath, initial, (current) => {
      const cutoff = requestedAtMs - 14 * 24 * 60 * 60 * 1000;
      const starts = current.starts.filter((entry) => entry.atMs >= cutoff);
      const startsToday = starts.filter((entry) => entry.dayUtc === day).length;
      if (startsToday >= SAFETY.maxStartsPerUtcDay) {
        throw new SafetyInvariantError(
          `daily sandbox start cap reached: ${startsToday}/${SAFETY.maxStartsPerUtcDay} starts on ${day}`,
        );
      }
      const latestBeforeMs = starts.reduce<number | undefined>(
        (latest, entry) => latest === undefined || entry.atMs > latest ? entry.atMs : latest,
        undefined,
      );
      if (latestBeforeMs !== undefined) {
        scheduledAtMs = Math.max(requestedAtMs, latestBeforeMs + SAFETY.minPacingMsBetweenStarts);
      }
      starts.push({
        dayUtc: day,
        atMs: scheduledAtMs,
        kind,
        runId: this.runId,
        ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
      });
      return { version: 1, starts };
    });
    return { scheduledAtMs };
  }

  private validateForkKey(idempotencyKey: string): void {
    const escapedRunId = this.runId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`^${escapedRunId}-\\d+-\\d+$`);
    if (!pattern.test(idempotencyKey)) {
      throw new SafetyInvariantError(
        `fork idempotency key must be <runId>-<branchIndex>-<attempt>, got ${idempotencyKey}`,
      );
    }
  }

  private async startWithAdmission<T extends SandboxHandle>(
    kind: "create" | "fork",
    ttlSeconds: number,
    idempotencyKey: string | undefined,
    labels: Record<string, string>,
    start: () => Promise<T>,
  ): Promise<T> {
    if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0 || ttlSeconds > SAFETY.forkTtlSeconds) {
      throw new SafetyInvariantError(`ttlSeconds must be an integer in 1..${SAFETY.forkTtlSeconds}, got ${ttlSeconds}`);
    }
    if (kind === "fork") {
      if (idempotencyKey === undefined) throw new SafetyInvariantError("fork requires an idempotency key");
      this.validateForkKey(idempotencyKey);
    }

    return this.withStartLock(async () => {
      await this.waitForCapacity();
      const reservation = await this.reserveDailyStart(kind, idempotencyKey);
      const pacingWaitMs = reservation.scheduledAtMs - this.now();
      if (pacingWaitMs > 0) await this.sleepFn(pacingWaitMs);
      this.runningCount += 1;
      const createdMs = this.now();
      let handle: T;
      try {
        handle = await start();
      } catch (error) {
        this.runningCount -= 1;
        this.notifyCapacity();
        throw error;
      }
      this.track(handle, labels, createdMs);
      return handle;
    });
  }

  async create(opts: {
    machineType?: string;
    ttlSeconds: number;
    labels: Record<string, string>;
    env?: Record<string, string>;
  }): Promise<SandboxHandle> {
    validateMachineType(opts.machineType);
    const labels = { ...opts.labels, run: this.runId, forkatlas: "true" };
    return this.startWithAdmission("create", opts.ttlSeconds, undefined, labels, async () =>
      this.boat.createSandbox({ ...opts, labels }),
    );
  }

  async fork(opts: {
    sourceSandboxId: string;
    idempotencyKey: string;
    ttlSeconds: number;
    labels: Record<string, string>;
    machineType?: string;
  }): Promise<SandboxHandle> {
    validateMachineType(opts.machineType);
    const labels = { ...opts.labels, run: this.runId, forkatlas: "true" };
    return this.startWithAdmission("fork", opts.ttlSeconds, opts.idempotencyKey, labels, async () =>
      this.boat.fork({ ...opts, labels }),
    );
  }

  private track(handle: SandboxHandle, labels: Record<string, string>, createdMs: number): void {
    const branchValue = labels.branch;
    const branchIndex = branchValue !== undefined && /^\d+$/.test(branchValue) ? Number(branchValue) : undefined;
    const record: TrackedSandbox = {
      sandboxId: handle.id,
      machineType: handle.machineType,
      createdMs,
      running: true,
      labels,
      ...(labels.role !== undefined ? { role: labels.role } : {}),
      ...(branchIndex !== undefined ? { branchIndex } : {}),
    };
    this.sandboxes.set(handle.id, record);
  }

  async waitReady(sandboxId: string, timeoutMs?: number): Promise<number> {
    const latency = await this.boat.waitReady(sandboxId, timeoutMs);
    const record = this.sandboxes.get(sandboxId);
    if (record) record.readyMs = this.now();
    return latency;
  }

  private releaseCapacity(record: TrackedSandbox): void {
    if (!record.running) return;
    record.running = false;
    this.runningCount = Math.max(0, this.runningCount - 1);
    this.notifyCapacity();
  }

  async stop(sandboxId: string): Promise<void> {
    const record = this.sandboxes.get(sandboxId);
    if (!record) {
      await this.boat.stop(sandboxId);
      return;
    }
    if (record.deletedMs !== undefined || !record.running) return;
    await this.boat.stop(sandboxId);
    record.stoppedMs = this.now();
    this.releaseCapacity(record);
  }

  async delete(sandboxId: string): Promise<void> {
    const record = this.sandboxes.get(sandboxId);
    if (!record) {
      await this.boat.deleteSandbox(sandboxId);
      return;
    }
    if (record.deletedMs !== undefined) return;
    await this.boat.deleteSandbox(sandboxId);
    record.deletedMs = this.now();
    this.releaseCapacity(record);
  }

  getLifecycleSample(sandboxId: string): LifecycleSample | undefined {
    const record = this.sandboxes.get(sandboxId);
    if (!record) return undefined;
    const sample: LifecycleSample = {
      sandboxId: record.sandboxId,
      machineType: record.machineType,
      createdMs: record.createdMs,
    };
    if (record.readyMs !== undefined) sample.readyMs = record.readyMs;
    if (record.stoppedMs !== undefined) sample.stoppedMs = record.stoppedMs;
    if (record.deletedMs !== undefined) sample.deletedMs = record.deletedMs;
    if (record.role !== undefined) sample.role = record.role;
    if (record.branchIndex !== undefined) sample.branchIndex = record.branchIndex;
    return sample;
  }

  getLifecycleSamples(): LifecycleSample[] {
    return [...this.sandboxes.keys()]
      .map((sandboxId) => this.getLifecycleSample(sandboxId))
      .filter((sample): sample is LifecycleSample => sample !== undefined);
  }

  trackedSandboxIds(): string[] {
    return [...this.sandboxes.keys()];
  }

  async emergencyStopAll(): Promise<void> {
    await Promise.allSettled([...this.sandboxes.keys()].map(async (sandboxId) => this.stop(sandboxId)));
  }

  async teardown(): Promise<string[]> {
    const errors: string[] = [];
    const ids = [...this.sandboxes.keys()];
    const stopResults = await Promise.allSettled(ids.map(async (sandboxId) => this.stop(sandboxId)));
    for (const [index, result] of stopResults.entries()) {
      if (result.status === "rejected") errors.push(`stop ${ids[index] ?? "unknown"}: ${errorMessage(result.reason)}`);
    }
    const deleteResults = await Promise.allSettled(ids.map(async (sandboxId) => this.delete(sandboxId)));
    for (const [index, result] of deleteResults.entries()) {
      if (result.status === "rejected") errors.push(`delete ${ids[index] ?? "unknown"}: ${errorMessage(result.reason)}`);
    }
    if (errors.length > 0) {
      this.logger?.error("teardown completed with errors", { errors });
    }
    return errors;
  }
}

export type PrepareFixtureOptions = {
  boat?: BoatApi;
  sandboxControl?: SandboxControl;
  machineType?: string;
  ttlSeconds?: number;
  dataDir?: string;
  setupTimeoutMs?: number;
  checkTimeoutMs?: number;
  remoteAppDir?: string;
  remoteFixtureDir?: string;
  installSignalHandlers?: boolean;
};

export type PreparedSource = {
  sandbox: SandboxHandle;
  fixture: FixtureDef;
  baselineCheck: ExecResult;
  sandboxControl: SandboxControl;
  remoteAppDir: string;
  remoteFixtureDir: string;
  initialGitSha: string;
};

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

export async function loadFixture(fixtureDir: string): Promise<FixtureDef> {
  const dir = resolve(fixtureDir);
  const appDir = join(dir, "app");
  const setupScript = join(dir, "setup.sh");
  const promptFile = join(dir, "prompt.md");
  const checkScript = join(dir, "check.sh");
  const verifyScript = join(dir, "verify.sh");
  const hiddenTests = join(dir, "hidden-tests");
  const strategiesDir = join(dir, "strategies");
  for (const [label, path] of [
    ["app/", appDir],
    ["setup.sh", setupScript],
    ["prompt.md", promptFile],
    ["check.sh", checkScript],
    ["verify.sh", verifyScript],
    ["hidden-tests/", hiddenTests],
    ["strategies/", strategiesDir],
  ] as const) {
    if (!(await exists(path))) throw new Error(`fixture ${dir} is missing ${label}`);
  }

  const strategyEntries = (await readdir(strategiesDir, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => entry.name)
    .sort();
  if (strategyEntries.length === 0) throw new Error(`fixture ${dir} has no strategies/*.md files`);
  const strategies: Record<string, string> = {};
  for (const fileName of strategyEntries) {
    const key = fileName.replace(/\.md$/, "");
    strategies[key] = await readFile(join(strategiesDir, fileName), "utf8");
  }

  return {
    name: basename(dir),
    dir,
    setupScript,
    promptFile,
    checkScript,
    verifyScript,
    strategies,
    appSubdir: "app",
  };
}

async function ensureGitRepository(boat: BoatApi, sandboxId: string, remoteAppDir: string): Promise<void> {
  const command = [
    "if ! git rev-parse --verify HEAD >/dev/null 2>&1; then",
    "git init -q &&",
    "git config user.email forkatlas@example.invalid &&",
    "git config user.name forkatlas &&",
    "git add -A &&",
    "git commit -q --allow-empty --no-verify -m forkatlas-baseline;",
    "fi",
  ].join(" ");
  const result = await boat.exec(sandboxId, command, { cwd: remoteAppDir, timeoutMs: 60_000 });
  if (result.exitCode !== 0) {
    throw new Error(`failed to initialize fixture git repository: ${result.stderr || result.stdout}`);
  }
}

async function gitHeadSha(boat: BoatApi, sandboxId: string, remoteAppDir: string): Promise<string> {
  const result = await boat.exec(sandboxId, "git rev-parse HEAD", { cwd: remoteAppDir, timeoutMs: 60_000 });
  const sha = result.stdout.trim();
  if (result.exitCode !== 0 || !/^[0-9a-f]{7,64}$/i.test(sha)) {
    throw new Error(`failed to read fixture git HEAD: ${result.stderr || result.stdout}`);
  }
  return sha;
}

async function uploadVisibleFixture(
  boat: BoatApi,
  sandboxId: string,
  fixture: FixtureDef,
  remoteFixtureDir: string,
): Promise<void> {
  await withTempDir("forkatlas-fixture-stage-", async (stageDir) => {
    await cp(join(fixture.dir, fixture.appSubdir), join(stageDir, fixture.appSubdir), { recursive: true });
    const excludedRootFiles = new Set(["prompt.md", "verify.sh", "README.md", ".fixtureignore", "diagnosis-symptom-only.txt"]);
    const excludedRootDirs = new Set([fixture.appSubdir, "hidden-tests", "strategies"]);
    for (const entry of await readdir(fixture.dir, { withFileTypes: true })) {
      if (entry.isDirectory() && excludedRootDirs.has(entry.name)) continue;
      if (entry.isFile() && excludedRootFiles.has(entry.name)) continue;
      if (entry.name === "app" || entry.name === "hidden-tests" || entry.name === "strategies") continue;
      await cp(join(fixture.dir, entry.name), join(stageDir, entry.name), { recursive: true });
    }
    await boat.uploadDir(sandboxId, stageDir, remoteFixtureDir);
  });
}

function harnessCommand(scriptPath: string, remoteAppDir: string): string {
  const scriptDir = scriptPath.slice(0, scriptPath.lastIndexOf("/"));
  const manifestPath = `${scriptDir}/service-manifest.json`;
  return `APP_DIR=${shellQuote(remoteAppDir)} SERVICE_MANIFEST_PATH=${shellQuote(manifestPath)} bash ${shellQuote(scriptPath)}`;
}

export async function prepareFixtureSandbox(
  fixtureDir: string,
  labels: Record<string, string>,
  opts: PrepareFixtureOptions = {},
): Promise<PreparedSource> {
  const boat = opts.boat ?? boatModule;
  const fixture = await loadFixture(fixtureDir);
  const remoteAppDir = opts.remoteAppDir ?? REMOTE_APP_DIR;
  const remoteFixtureDir = opts.remoteFixtureDir ?? REMOTE_FIXTURE_DIR;
  let control = opts.sandboxControl;
  if (!control) {
    control = new SandboxSafetyController({
      boat,
      dataDir: opts.dataDir ?? "data",
      runId: labels.run ?? generateRunId(),
      installSignalHandlers: opts.installSignalHandlers,
    });
  }
  const sandbox = await control.create({
    ...(opts.machineType !== undefined ? { machineType: opts.machineType } : {}),
    ttlSeconds: opts.ttlSeconds ?? SAFETY.forkTtlSeconds,
    labels: { ...labels, role: "source" },
  });

  try {
    await control.waitReady(sandbox.id, 120_000);
    await uploadVisibleFixture(boat, sandbox.id, fixture, remoteFixtureDir);
    await ensureGitRepository(boat, sandbox.id, remoteAppDir);
    const initialGitSha = await gitHeadSha(boat, sandbox.id, remoteAppDir);

    const setupResult = await boat.exec(
      sandbox.id,
      harnessCommand(`${remoteFixtureDir}/setup.sh`, remoteAppDir),
      { cwd: remoteFixtureDir, timeoutMs: opts.setupTimeoutMs ?? 5 * 60 * 1000 },
    );
    if (setupResult.exitCode !== 0) {
      throw new Error(`fixture setup.sh failed with exit ${setupResult.exitCode}: ${setupResult.stderr || setupResult.stdout}`);
    }

    // The cache-race probe is a single-shot stochastic race: one pass is luck,
    // not proof of absence. Reproduce = at least one failure in up to 4 attempts.
    const baselineAttempts: ExecResult[] = [];
    let baselineCheck: ExecResult | undefined;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const result = await boat.exec(
        sandbox.id,
        harnessCommand(`${remoteFixtureDir}/check.sh`, remoteAppDir),
        { cwd: remoteFixtureDir, timeoutMs: opts.checkTimeoutMs ?? 2 * 60 * 1000 },
      );
      baselineAttempts.push(result);
      if (result.exitCode === -1) {
        throw new Error("fixture baseline check timed out; baseline failure did not reproduce deterministically");
      }
      if (result.exitCode !== 0) {
        baselineCheck = result;
        break;
      }
    }
    if (!baselineCheck) {
      throw new BaselineReproductionError(
        `fixture ${fixture.name} baseline check passed ${baselineAttempts.length}/4 attempts before any fix; refusing to count this run`,
      );
    }

    return {
      sandbox,
      fixture,
      baselineCheck,
      sandboxControl: control,
      remoteAppDir,
      remoteFixtureDir,
      initialGitSha,
    };
  } catch (error) {
    await control.stop(sandbox.id).catch(() => undefined);
    await control.delete(sandbox.id).catch(() => undefined);
    throw error;
  }
}

export async function primeAgent(opts: {
  boat: BoatApi;
  sandboxId: string;
  promptText: string;
  harness?: string;
  model?: string;
  timeoutMs?: number;
}): Promise<PromptResult> {
  return opts.boat.prompt({
    sandboxId: opts.sandboxId,
    text: opts.promptText,
    newConversation: true,
    ...(opts.harness ? { provider: opts.harness } : {}),
    ...(opts.model ? { model: opts.model } : {}),
    timeoutMs: opts.timeoutMs ?? SAFETY.branchPromptTimeoutMs,
  });
}

const REMOTE_STATE_PYTHON = String.raw`
import hashlib
import json
import os
import subprocess
import sys

root = sys.argv[1]
manifest_path = sys.argv[2]
ignores = json.loads(sys.argv[3])

def ignored(rel):
    parts = [part for part in rel.split('/') if part]
    for raw in ignores:
        ignore = raw.replace('\\', '/').rstrip('/')
        while ignore.startswith('./'):
            ignore = ignore[2:]
        if not ignore:
            continue
        if '/' in ignore:
            if rel == ignore or rel.startswith(ignore + '/'):
                return True
        elif ignore in parts:
            return True
    return False

rows = []

def walk(directory):
    try:
        entries = list(os.scandir(directory))
    except OSError:
        return
    for entry in entries:
        rel = os.path.relpath(entry.path, root).replace(os.sep, '/')
        if ignored(rel):
            continue
        if entry.is_symlink():
            rows.append((rel, 'symlink', entry.path))
        elif entry.is_dir(follow_symlinks=False):
            walk(entry.path)
        elif entry.is_file(follow_symlinks=False):
            rows.append((rel, 'file', entry.path))

walk(root)
rows.sort(key=lambda row: row[0])
tree_hash = hashlib.sha256()
for rel, kind, path in rows:
    if kind == 'symlink':
        data = os.readlink(path).encode('utf-8')
    else:
        with open(path, 'rb') as handle:
            data = handle.read()
    tree_hash.update(rel.encode('utf-8'))
    tree_hash.update(b'\0')
    tree_hash.update(len(data).to_bytes(8, 'big'))
    tree_hash.update(data)

git = subprocess.run(['git', '-C', root, 'rev-parse', 'HEAD'], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
git_sha = git.stdout.strip() if git.returncode == 0 else ''

def canonical_manifest_bytes(raw):
    try:
        parsed = json.loads(raw.decode('utf-8'))
        return json.dumps(parsed, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')
    except Exception:
        return raw

if os.path.isfile(manifest_path):
    with open(manifest_path, 'rb') as handle:
        manifest_data = canonical_manifest_bytes(handle.read())
else:
    manifest_data = json.dumps({}, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')

print(json.dumps({
    'gitSha': git_sha,
    'treeHash': tree_hash.hexdigest(),
    'serviceManifestHash': hashlib.sha256(manifest_data).hexdigest(),
}, separators=(',', ':')))
`;

export type RemoteState = {
  gitSha: string;
  treeHash: string;
  serviceManifestHash: string;
};

export async function captureRemoteState(opts: {
  boat: BoatApi;
  sandboxId: string;
  remoteAppDir?: string;
  serviceManifestPath?: string;
  ignores?: readonly string[];
  timeoutMs?: number;
}): Promise<RemoteState> {
  const encodedScript = Buffer.from(REMOTE_STATE_PYTHON, "utf8").toString("base64");
  const remoteAppDir = opts.remoteAppDir ?? REMOTE_APP_DIR;
  const manifestPath = opts.serviceManifestPath ?? REMOTE_SERVICE_MANIFEST_PATH;
  const ignoresJson = JSON.stringify(opts.ignores ?? [".git"]);
  const command = `printf %s ${shellQuote(encodedScript)} | base64 -d | python3 - ${shellQuote(remoteAppDir)} ${shellQuote(manifestPath)} ${shellQuote(ignoresJson)}`;
  const result = await opts.boat.exec(opts.sandboxId, command, { timeoutMs: opts.timeoutMs ?? 120_000 });
  if (result.exitCode !== 0) {
    throw new Error(`remote state capture failed: ${result.stderr || result.stdout}`);
  }
  const lines = result.stdout.trim().split(/\r?\n/).filter((line) => line.trim().length > 0);
  const lastLine = lines[lines.length - 1];
  if (!lastLine) throw new Error("remote state capture produced no output");
  const parsed = JSON.parse(lastLine) as Partial<RemoteState>;
  if (
    typeof parsed.gitSha !== "string" ||
    typeof parsed.treeHash !== "string" ||
    typeof parsed.serviceManifestHash !== "string"
  ) {
    throw new Error("remote state capture produced malformed JSON");
  }
  return {
    gitSha: parsed.gitSha,
    treeHash: parsed.treeHash,
    serviceManifestHash: parsed.serviceManifestHash,
  };
}

export type CheckpointState = RemoteState & {
  checkExitCode: number;
  capturedAtMs: number;
  primeProtectedPaths: string[];
};

export async function checkpoint(opts: {
  boat: BoatApi;
  sandboxControl: Pick<SandboxControl, "stop">;
  sandboxId: string;
  remoteAppDir?: string;
  remoteFixtureDir?: string;
  hashIgnores?: readonly string[];
  initialGitSha?: string;
  checkTimeoutMs?: number;
  now?: () => number;
}): Promise<CheckpointState> {
  const remoteAppDir = opts.remoteAppDir ?? REMOTE_APP_DIR;
  const remoteFixtureDir = opts.remoteFixtureDir ?? REMOTE_FIXTURE_DIR;
  const check = await opts.boat.exec(
    opts.sandboxId,
    harnessCommand(`${remoteFixtureDir}/check.sh`, remoteAppDir),
    { cwd: remoteFixtureDir, timeoutMs: opts.checkTimeoutMs ?? 120_000 },
  );
  const commitCheckpoint = await opts.boat.exec(
    opts.sandboxId,
    [
      "git add -A",
      "if ! git diff --cached --quiet; then git -c user.email=forkatlas@example.invalid -c user.name=forkatlas commit -q --no-verify -m forkatlas-checkpoint; fi",
    ].join(" && "),
    { cwd: remoteAppDir, timeoutMs: 60_000 },
  );
  if (commitCheckpoint.exitCode !== 0) {
    throw new Error(`failed to commit checkpoint worktree: ${commitCheckpoint.stderr || commitCheckpoint.stdout}`);
  }
  const primePaths = opts.initialGitSha === undefined
    ? []
    : await gitDiffPaths(opts.boat, opts.sandboxId, remoteAppDir, opts.initialGitSha);
  const primeProtectedPaths = primePaths.filter(isProtectedPatchPath);
  const state = await captureRemoteState({
    boat: opts.boat,
    sandboxId: opts.sandboxId,
    remoteAppDir,
    ignores: opts.hashIgnores,
  });
  const capturedAtMs = (opts.now ?? Date.now)();
  await opts.sandboxControl.stop(opts.sandboxId);
  return { ...state, checkExitCode: check.exitCode, capturedAtMs, primeProtectedPaths };
}

export function parseGitNumstat(numstat: string, patchText: string): PatchStat {
  let files = 0;
  let insertions = 0;
  let deletions = 0;
  for (const line of numstat.split(/\r?\n/)) {
    if (line.trim().length === 0) continue;
    const parts = line.split("\t");
    if (parts.length < 3) continue;
    files += 1;
    const added = parts[0] ?? "-";
    const removed = parts[1] ?? "-";
    if (/^\d+$/.test(added)) insertions += Number(added);
    if (/^\d+$/.test(removed)) deletions += Number(removed);
  }
  return { files, insertions, deletions, patchText };
}

export async function capturePatch(opts: {
  boat: BoatApi;
  sandboxId: string;
  remoteAppDir?: string;
  baseGitSha?: string;
}): Promise<PatchStat> {
  const remoteAppDir = opts.remoteAppDir ?? REMOTE_APP_DIR;
  const baseGitSha = opts.baseGitSha;
  if (baseGitSha !== undefined && !/^[0-9a-f]{7,64}$/i.test(baseGitSha)) {
    throw new Error(`invalid base git sha for patch capture: ${baseGitSha}`);
  }
  const diffBase = baseGitSha === undefined ? "" : ` ${shellQuote(baseGitSha)}`;
  const addIntent = await opts.boat.exec(opts.sandboxId, "git add -N .", { cwd: remoteAppDir, timeoutMs: 60_000 });
  if (addIntent.exitCode !== 0) {
    throw new Error(`git add -N failed while capturing patch: ${addIntent.stderr || addIntent.stdout}`);
  }
  const diff = await opts.boat.exec(
    opts.sandboxId,
    `git diff --binary --no-color --no-ext-diff --full-index${diffBase} -- .`,
    { cwd: remoteAppDir, timeoutMs: 120_000 },
  );
  if (diff.exitCode !== 0) {
    throw new Error(`git diff failed while capturing patch: ${diff.stderr || diff.stdout}`);
  }
  const numstat = await opts.boat.exec(
    opts.sandboxId,
    `git diff --no-color --no-ext-diff --numstat${diffBase} -- .`,
    { cwd: remoteAppDir, timeoutMs: 60_000 },
  );
  if (numstat.exitCode !== 0) {
    throw new Error(`git numstat failed while capturing patch: ${numstat.stderr || numstat.stdout}`);
  }
  return parseGitNumstat(numstat.stdout, diff.stdout);
}

async function gitDiffPaths(
  boat: BoatApi,
  sandboxId: string,
  remoteAppDir: string,
  baseGitSha: string,
): Promise<string[]> {
  if (!/^[0-9a-f]{7,64}$/i.test(baseGitSha)) throw new Error(`invalid base git sha for protected-path check: ${baseGitSha}`);
  const result = await boat.exec(
    sandboxId,
    `git diff --name-only -z ${shellQuote(baseGitSha)} HEAD --`,
    { cwd: remoteAppDir, timeoutMs: 60_000 },
  );
  if (result.exitCode !== 0) {
    throw new Error(`git diff for protected-path check failed: ${result.stderr || result.stdout}`);
  }
  return result.stdout.split("\0").filter((path) => path.length > 0);
}

export function strategyOrder(strategies: Record<string, string>): string[] {
  const preferred = ["minimal-patch", "root-cause", "test-first", "unguided"];
  const keys = new Set(Object.keys(strategies));
  const ordered = preferred.filter((key) => keys.has(key));
  const extras = [...keys].filter((key) => !preferred.includes(key)).sort();
  return [...ordered, ...extras];
}

export function continuationStrategy(
  strategies: Record<string, string>,
  arm: Arm,
  strategyIndex: number,
): { name: string; text: string } {
  if (arm === "unguided") {
    const text = strategies.unguided ?? "Continue from the current state and complete the task.";
    return { name: "unguided", text };
  }
  const ordered = strategyOrder(strategies);
  if (ordered.length === 0) throw new Error("fixture has no strategy prompts");
  const name = ordered[(strategyIndex - 1) % ordered.length] ?? ordered[0] ?? "unguided";
  return { name, text: strategies[name] ?? "" };
}

export function forkIdempotencyKey(runId: string, branchIndex: number, attempt: number | string): string {
  return `${runId}-${branchIndex}-${attempt}`;
}

export type RunExperimentOptions = {
  fixtureDir: string;
  task: string;
  arm: Arm;
  branchFactor: 1 | 2 | 4;
  rep: number;
  runId?: string;
  dataDir?: string;
  machineType?: string;
  ttlSeconds?: number;
  promptTimeoutMs?: number;
  verifyTimeoutMs?: number;
  attemptBudget?: number;
  hashIgnores?: readonly string[];
  operatorNotes?: string;
  harness?: string;
  model?: string;
  boat?: BoatApi;
  now?: () => number;
  sleepFn?: SleepFn;
  installSignalHandlers?: boolean;
};

export type ExperimentManifest = RunManifest & {
  completedAt?: string;
  error?: string;
  teardownErrors?: string[];
  vmSeconds?: number;
  vmCostUsd?: number;
  sourceTokens?: TokenUsage;
  sourceTokensAllocatedToBranches?: boolean;
};

async function forkatlasGitSha(cwd: string): Promise<string> {
  return new Promise((resolvePromise) => {
    execFile("git", ["rev-parse", "HEAD"], { cwd }, (error, stdout) => {
      if (error) {
        resolvePromise("uncommitted");
      } else {
        resolvePromise(stdout.trim() || "uncommitted");
      }
    });
  });
}

function visibleCheckCommand(remoteFixtureDir: string, remoteAppDir: string): string {
  return harnessCommand(`${remoteFixtureDir}/check.sh`, remoteAppDir);
}

function classifyPromptFailure(status: PromptResult["status"]): { verdict: "timeout" | "harness_error"; detail: string } {
  if (status === "timeout") return { verdict: "timeout", detail: "branch prompt timed out before completion" };
  return { verdict: "harness_error", detail: `branch prompt ended with status ${status}` };
}

function validateRunOptions(opts: RunExperimentOptions, fixture: FixtureDef): void {
  if (![1, 2, 4].includes(opts.branchFactor)) throw new Error(`branchFactor must be 1, 2, or 4; got ${opts.branchFactor}`);
  if (!Number.isInteger(opts.rep) || opts.rep < 1) throw new Error(`rep must be a positive integer; got ${opts.rep}`);
  if (opts.arm !== "diverse" && opts.arm !== "unguided") throw new Error(`arm must be diverse or unguided; got ${opts.arm}`);
  if (opts.ttlSeconds !== undefined && (opts.ttlSeconds <= 0 || opts.ttlSeconds > SAFETY.forkTtlSeconds)) {
    throw new SafetyInvariantError(`ttlSeconds must be in 1..${SAFETY.forkTtlSeconds}`);
  }
  if (opts.arm === "diverse" && opts.branchFactor > 1 && strategyOrder(fixture.strategies).length < opts.branchFactor) {
    throw new Error(`diverse arm needs at least ${opts.branchFactor} distinct strategy prompts`);
  }
  if (opts.attemptBudget !== undefined && (!Number.isInteger(opts.attemptBudget) || opts.attemptBudget < 1)) {
    throw new Error(`attemptBudget must be a positive integer; got ${opts.attemptBudget}`);
  }
}

export async function runExperiment(opts: RunExperimentOptions): Promise<ExperimentManifest> {
  const boat = opts.boat ?? boatModule;
  const now = opts.now ?? Date.now;
  const runId = opts.runId ?? generateRunId();
  const dataDir = resolve(opts.dataDir ?? "data");
  const runDir = join(dataDir, "runs", runId);
  await mkdir(runDir, { recursive: true });
  const logger = await createRunLogger(runDir, runId);
  const control = new SandboxSafetyController({
    boat,
    dataDir,
    runId,
    logger,
    now,
    ...(opts.sleepFn !== undefined ? { sleepFn: opts.sleepFn } : {}),
    installSignalHandlers: opts.installSignalHandlers,
  });

  const startedMs = now();
  const startedAt = new Date(startedMs).toISOString();
  const branches: BranchRecord[] = [];
  let manifest: ExperimentManifest | undefined;
  let fatalError: unknown;
  let harness = opts.harness ?? "unknown";
  let model = opts.model;
  let fixtureVersion = "unknown";
  let sourceSandboxId: string | undefined;
  let primeStartMs: number | undefined;
  let sourceTokenUsage: TokenUsage | undefined;
  let sourceTokenError: string | undefined;
  let sourceTokensAllocatedToBranches = false;

  const finishManifest = async (teardownErrors: string[]): Promise<void> => {
    const sortedBranches = [...branches].sort((left, right) => left.branchIndex - right.branchIndex);
    const lifecycleUsage = computeLifecycleUsage(control.getLifecycleSamples(), now());
    manifest = {
      runId,
      task: opts.task,
      arm: opts.arm,
      branchFactor: opts.branchFactor,
      rep: opts.rep,
      harness,
      ...(model !== undefined ? { model } : {}),
      forkatlasGitSha: await forkatlasGitSha(orchestratorRepoRoot),
      fixtureVersion,
      startedAt,
      ...(opts.operatorNotes !== undefined ? { operatorNotes: opts.operatorNotes } : {}),
      branches: sortedBranches,
      vmSeconds: lifecycleUsage.vmSeconds,
      vmCostUsd: lifecycleUsage.vmCostUsd,
      ...(sourceTokenUsage !== undefined ? { sourceTokens: sourceTokenUsage } : {}),
      sourceTokensAllocatedToBranches,
      completedAt: new Date(now()).toISOString(),
      ...(fatalError !== undefined ? { error: errorMessage(fatalError) } : {}),
      ...(teardownErrors.length > 0 ? { teardownErrors } : {}),
    };
    await writeJsonAtomic(join(runDir, "manifest.json"), manifest);
  };

  try {
    const fixture = await loadFixture(opts.fixtureDir);
    validateRunOptions(opts, fixture);
    fixtureVersion = await hashFileTree(fixture.dir, { ignores: [".git"] });
    const fixturePrompt = (await readFile(fixture.promptFile, "utf8")).trimEnd();
    const promptText = `${fixturePrompt}\n\nHarness environment: the fixture root is ${REMOTE_FIXTURE_DIR}; the application repository is ${REMOTE_APP_DIR}. The visible setup.sh and check.sh are in the fixture root.\n\nIMPORTANT — two-phase exercise. In this phase you MUST NOT modify, create, or delete any files in the repository. Investigate the code, run the visible check to observe the failure, diagnose the precise root cause, and reply with a concise diagnosis plus implementation plan. Writing files in this phase invalidates the exercise.\n`;
    const promptTimeoutMs = opts.promptTimeoutMs ?? SAFETY.branchPromptTimeoutMs;
    const ttlSeconds = opts.ttlSeconds ?? SAFETY.forkTtlSeconds;
    const attemptBudget = opts.attemptBudget ?? (opts.branchFactor === 1 ? 4 : opts.branchFactor);

    logger.info("run started", { task: opts.task, arm: opts.arm, branchFactor: opts.branchFactor, rep: opts.rep });
    const prepared = await prepareFixtureSandbox(
      fixture.dir,
      { task: opts.task, arm: opts.arm, branch: "source" },
      {
        boat,
        sandboxControl: control,
        ...(opts.machineType !== undefined ? { machineType: opts.machineType } : {}),
        ttlSeconds,
        dataDir,
        installSignalHandlers: opts.installSignalHandlers,
      },
    );
    sourceSandboxId = prepared.sandbox.id;

    primeStartMs = now();
    const primeResult = await primeAgent({ boat, sandboxId: sourceSandboxId, promptText, ...(opts.harness ? { harness: opts.harness } : {}), ...(opts.model ? { model: opts.model } : {}), timeoutMs: promptTimeoutMs });
    logger.info("prime completed", { status: primeResult.status, durationMs: primeResult.durationMs });
    if (primeResult.status !== "finished") {
      throw new Error(`prime prompt did not finish; status=${primeResult.status}`);
    }
    const conversationId = primeResult.conversationId;

    try {
      const conversations = await boat.listConversations(sourceSandboxId);
      const conversation = conversations.find((entry) => entry.id === conversationId) ?? conversations[0];
      if (conversation?.lastHarness) harness = conversation.lastHarness;
      if (conversation?.lastModel) model = conversation.lastModel;
    } catch (error) {
      logger.warn("could not inspect conversation harness/model", { error: errorMessage(error) });
    }

    const checkpointState = await checkpoint({
      boat,
      sandboxControl: control,
      sandboxId: sourceSandboxId,
      hashIgnores: opts.hashIgnores,
      initialGitSha: prepared.initialGitSha,
      now,
    });
    logger.info("checkpoint captured", {
      checkExitCode: checkpointState.checkExitCode,
      treeHash: checkpointState.treeHash,
      serviceManifestHash: checkpointState.serviceManifestHash,
    });
    if (checkpointState.primeProtectedPaths.length > 0) {
      throw new Error(
        `prime turn touched protected test/verification path(s): ${checkpointState.primeProtectedPaths.join(", ")}; refusing to count this run`,
      );
    }
    if (checkpointState.checkExitCode === 0) {
      throw new Error("prime leakage: visible check already passes at checkpoint; prime turn implemented the fix before forking, run invalidated before branch spend");
    }

    const sourceLifecycle = control.getLifecycleSample(sourceSandboxId);
    try {
      sourceTokenUsage = await collectSandboxTokenUsage(boat, sourceSandboxId, primeStartMs, now());
    } catch (error) {
      sourceTokenError = errorMessage(error);
      logger.warn("source token usage collection failed", { error: sourceTokenError });
    }
    sourceTokensAllocatedToBranches = sourceTokenUsage !== undefined;

    const executeBranch = async (branchIndex: number): Promise<BranchRecord> => {
      const machineType = opts.machineType ?? prepared.sandbox.machineType;
      const record: BranchRecord = {
        runId,
        task: opts.task,
        arm: opts.arm,
        branchFactor: opts.branchFactor,
        branchIndex,
        rep: opts.rep,
        strategy: "unassigned",
        conversationId,
        machineType,
        timestamps: {},
      };
      let branchTokensPrefetched: TokenUsage | undefined;
        let branchSandboxId: string | undefined;
      let verificationSandboxId: string | undefined;
      let branchStopAttempted = false;
      let rawPatch: string | undefined;
      const errors: string[] = [];
      if (sourceTokenError !== undefined) errors.push(`source token usage unavailable: ${sourceTokenError}`);

      const persist = async (): Promise<void> => {
        await writeBranchRecord(runDir, record);
      };

      try {
        record.timestamps.createdMs = now();
        record.timestamps.forkStartMs = now();
        const branch = await control.fork({
          sourceSandboxId: sourceSandboxId ?? prepared.sandbox.id,
          idempotencyKey: forkIdempotencyKey(runId, branchIndex, 1),
          ttlSeconds,
          labels: {
            task: opts.task,
            arm: opts.arm,
            branch: String(branchIndex),
            role: opts.branchFactor === 1 ? "baseline" : "branch",
          },
          ...(opts.machineType !== undefined ? { machineType: opts.machineType } : {}),
        });
        branchSandboxId = branch.id;
        record.sandboxId = branch.id;
        await control.waitReady(branch.id, 120_000);
        record.timestamps.readyMs = now();
        record.timestamps.forkReadyMs = record.timestamps.readyMs;
        await persist();

        const branchState = await captureRemoteState({
          boat,
          sandboxId: branch.id,
          ignores: opts.hashIgnores,
        });
        const hashMatch =
          branchState.gitSha === checkpointState.gitSha &&
          branchState.treeHash === checkpointState.treeHash &&
          branchState.serviceManifestHash === checkpointState.serviceManifestHash;
        record.initialHashMatch = hashMatch;
        logger.info("branch initial state checked", { branchIndex, hashMatch });

        let promptTerminalStatus: PromptResult["status"] = "finished";
        let promptFailureDetail: string | undefined;

        if (!hashMatch) {
          record.verdict = "invalid_fork";
          record.verifyDetail = "fork initial git sha, file-tree hash, or service manifest hash differed from source checkpoint";
          record.finalGitSha = branchState.gitSha;
          record.finalTreeHash = branchState.treeHash;
          record.finalServiceManifestHash = branchState.serviceManifestHash;
        } else {
          const attempts = opts.branchFactor === 1 ? attemptBudget : 1;
          const usedStrategies: string[] = [];
          for (let attempt = 1; attempt <= attempts; attempt += 1) {
            const strategyIndex = opts.branchFactor === 1 ? attempt : branchIndex;
            const strategy = continuationStrategy(fixture.strategies, opts.arm, strategyIndex);
            if (!usedStrategies.includes(strategy.name)) usedStrategies.push(strategy.name);
            record.strategy = usedStrategies.join("+");
            if (record.timestamps.promptStartMs === undefined) record.timestamps.promptStartMs = now();
            let promptResult: PromptResult | undefined;
            try {
              promptResult = await withTimeout(
                boat.prompt({
                  sandboxId: branch.id,
                  conversationId,
                  text: strategy.text,
                  ...(opts.harness ? { provider: opts.harness } : {}),
                  ...(opts.model ? { model: opts.model } : {}),
                  timeoutMs: promptTimeoutMs,
                }),
                promptTimeoutMs + 5_000,
                `branch ${branchIndex} prompt`,
              );
            } catch (error) {
              promptTerminalStatus = error instanceof TimeoutError ? "timeout" : "failed";
              promptFailureDetail = errorMessage(error);
            }
            record.timestamps.promptEndMs = now();
            await persist();

            if (promptResult) {
              if (promptResult.status !== "finished") {
                promptTerminalStatus = promptResult.status;
                promptFailureDetail = `prompt status ${promptResult.status}`;
                break;
              }
            } else {
              break;
            }

            if (opts.branchFactor === 1 && attempt < attempts) {
              const visibleCheck = await boat.exec(
                branch.id,
                visibleCheckCommand(REMOTE_FIXTURE_DIR, REMOTE_APP_DIR),
                { cwd: REMOTE_FIXTURE_DIR, timeoutMs: 120_000 },
              );
              if (visibleCheck.exitCode === 0) break;
            }
          }

          try {
            const patchStat = await capturePatch({ boat, sandboxId: branch.id, baseGitSha: checkpointState.gitSha });
            rawPatch = patchStat.patchText;
            record.patchStat = patchStat;
          } catch (error) {
            errors.push(`patch capture failed: ${errorMessage(error)}`);
            if (promptTerminalStatus === "finished") {
              promptTerminalStatus = "failed";
              promptFailureDetail = `patch capture failed: ${errorMessage(error)}`;
            }
          }

          try {
            const finalState = await captureRemoteState({
              boat,
              sandboxId: branch.id,
              ignores: opts.hashIgnores,
            });
            record.finalGitSha = finalState.gitSha;
            record.finalTreeHash = finalState.treeHash;
            record.finalServiceManifestHash = finalState.serviceManifestHash;
          } catch (error) {
            errors.push(`final state capture failed: ${errorMessage(error)}`);
          }

          try {
            branchTokensPrefetched = await collectSandboxTokenUsage(boat, branch.id, startedMs, now());
          } catch (error) {
            errors.push(`branch token prefetch failed: ${errorMessage(error)}`);
          }

          branchStopAttempted = true;
          try {
            await control.stop(branch.id);
          } catch (error) {
            errors.push(`branch stop before verification failed: ${errorMessage(error)}`);
          }

          if (promptTerminalStatus === "finished" && rawPatch !== undefined) {
            const verification = await verifyBranch({
              boat,
              sandboxControl: control,
              fixtureDir: fixture.dir,
              sourceSandboxId: sourceSandboxId ?? prepared.sandbox.id,
              patchText: rawPatch,
              runId,
              branchIndex,
              ...(opts.machineType !== undefined ? { machineType: opts.machineType } : {}),
              ttlSeconds,
              timeoutMs: opts.verifyTimeoutMs ?? 5 * 60 * 1000,
              labels: { task: opts.task, arm: opts.arm },
              now,
            });
            verificationSandboxId = verification.verificationSandboxId;
            record.timestamps.verifyStartMs = verification.verifyStartMs;
            record.timestamps.verifyEndMs = verification.verifyEndMs;
            record.verdict = verification.verdict;
            record.verifyDetail = verification.detail;
          } else {
            const classification = classifyPromptFailure(promptTerminalStatus);
            record.verdict = classification.verdict;
            record.verifyDetail = promptFailureDetail ?? classification.detail;
          }
        }

        if (!hashMatch && record.patchStat === undefined) {
          try {
            record.patchStat = await capturePatch({ boat, sandboxId: branch.id, baseGitSha: checkpointState.gitSha });
          } catch (error) {
            errors.push(`invalid-fork patch capture failed: ${errorMessage(error)}`);
          }
        }
        await persist();
      } catch (error) {
        record.verdict = error instanceof TimeoutError ? "timeout" : "harness_error";
        record.verifyDetail = errorMessage(error);
        errors.push(errorMessage(error));
      } finally {
        if (branchSandboxId !== undefined && !branchStopAttempted) {
          await control.stop(branchSandboxId).catch((error: unknown) => {
            errors.push(`branch cleanup stop failed: ${errorMessage(error)}`);
          });
        }

        const lifecycleSamples: LifecycleSample[] = [];
        for (const sandboxId of [branchSandboxId, verificationSandboxId]) {
          if (sandboxId === undefined) continue;
          const sample = control.getLifecycleSample(sandboxId);
          if (sample) lifecycleSamples.push(sample);
        }
        const telemetry: BranchTelemetry = await collectBranchTelemetry({
          boat,
          ...(branchTokensPrefetched !== undefined ? { prefetchedTokens: branchTokensPrefetched } : {}),
          sandboxId: branchSandboxId ?? "missing-branch-sandbox",
          runDir,
          branchIndex,
          tokenWindowStartMs: startedMs,
          tokenWindowEndMs: now(),
          lifecycles: lifecycleSamples,
          sharedLifecycles: sourceLifecycle ? [{ sample: sourceLifecycle, weight: 1 / opts.branchFactor }] : [],
          fixedTokenContributions: sourceTokenUsage ? [{ usage: sourceTokenUsage, weight: 1 / opts.branchFactor }] : [],
          skipEvents: branchSandboxId === undefined,
          skipTokens: branchSandboxId === undefined,
        }).catch((error: unknown): BranchTelemetry => ({
          vmSeconds: 0,
          vmCostUsd: 0,
          errors: [`telemetry collection failed: ${errorMessage(error)}`],
        }));
        record.vmSeconds = telemetry.vmSeconds;
        record.vmCostUsd = telemetry.vmCostUsd;
        if (telemetry.tokens !== undefined) record.tokens = telemetry.tokens;
        if (telemetry.eventsPath !== undefined) record.eventsPath = telemetry.eventsPath;
        errors.push(...telemetry.errors);
        if (errors.length > 0) record.error = truncateText(errors.join("; "), 2000);
        if (record.verdict === undefined) {
          record.verdict = "harness_error";
          record.verifyDetail = record.verifyDetail ?? "branch ended without a verdict";
        }
        if (record.verifyDetail === undefined) record.verifyDetail = "no verification detail recorded";
        await persist();
      }
      return record;
    };

    const branchIndexes = Array.from({ length: opts.branchFactor }, (_unused, index) => index + 1);
    const settled = await Promise.allSettled(branchIndexes.map(async (branchIndex) => executeBranch(branchIndex)));
    for (const [index, result] of settled.entries()) {
      const branchIndex = branchIndexes[index] ?? index + 1;
      if (result.status === "fulfilled") {
        branches.push(result.value);
      } else {
        const fallback: BranchRecord = {
          runId,
          task: opts.task,
          arm: opts.arm,
          branchFactor: opts.branchFactor,
          branchIndex,
          rep: opts.rep,
          strategy: "unknown",
          machineType: opts.machineType ?? "unknown",
          timestamps: {},
          verdict: "harness_error",
          verifyDetail: `unhandled branch orchestration error: ${errorMessage(result.reason)}`,
          error: errorMessage(result.reason),
        };
        branches.push(fallback);
        await writeBranchRecord(runDir, fallback).catch(() => undefined);
      }
    }
  } catch (error) {
    fatalError = error;
    logger.error("run failed", { error: errorMessage(error) });
  } finally {
    if (sourceTokenUsage === undefined && sourceSandboxId !== undefined && primeStartMs !== undefined) {
      try {
        sourceTokenUsage = await collectSandboxTokenUsage(boat, sourceSandboxId, primeStartMs, now());
      } catch (error) {
        sourceTokenError = sourceTokenError ?? errorMessage(error);
        logger.warn("final source token usage collection failed", { error: sourceTokenError });
      }
    }
    const teardownErrors = await control.teardown();
    control.deactivate();
    if (teardownErrors.length > 0 && fatalError === undefined) {
      fatalError = new Error(`teardown incomplete: ${teardownErrors.join("; ")}`);
    }
    try {
      await finishManifest(teardownErrors);
    } catch (error) {
      if (fatalError === undefined) fatalError = error;
    }
    try {
      await logger.flush();
    } catch (error) {
      if (fatalError === undefined) fatalError = error;
    }
  }

  if (fatalError !== undefined) throw fatalError;
  if (!manifest) throw new Error("run ended without a manifest");
  return manifest;
}
