import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";

import type { ExecResult, PromptResult, SandboxHandle } from "./boat.js";
import {
  BaselineReproductionError,
  SandboxSafetyController,
  prepareFixtureSandbox,
  runExperiment,
} from "./orchestrator.js";
import type { BoatApi, SandboxControl } from "./orchestrator.js";
import { redactString } from "./util.js";
import { protectedPathsInPatch, verifyBranch } from "./verify.js";

type MockSandboxState = {
  id: string;
  machineType: string;
  stopped: boolean;
  deleted: boolean;
  checkResults: number[];
  checkIndex: number;
  patchText: string;
  numstat: string;
  state: {
    gitSha: string;
    treeHash: string;
    serviceManifestHash: string;
  };
  labels: Record<string, string>;
};

function execResult(exitCode: number, stdout = "", stderr = ""): ExecResult {
  return { exitCode, stdout, stderr, durationMs: 1 };
}

class MockBoat {
  readonly sandboxes = new Map<string, MockSandboxState>();
  activeCount = 0;
  maxActiveCount = 0;
  forkCalls = 0;
  promptCalls: { sandboxId: string; text: string; conversationId?: string }[] = [];
  execCalls: string[] = [];
  forkKeys: string[] = [];
  verifyStdout = '{"pass":true,"detail":"hidden checks passed"}\n';
  protectedDiffOutput = "";
  defaultPatch = "diff --git a/src/index.ts b/src/index.ts\nindex 257cc56..5716ca5 100644\n--- a/src/index.ts\n+++ b/src/index.ts\n@@ -1 +1 @@\n-old\n+new\n";
  defaultNumstat = "1\t1\tsrc/index.ts\n";
  initialCheckResults = [1, 1];
  private nextId = 0;

  private activate(): void {
    this.activeCount += 1;
    this.maxActiveCount = Math.max(this.maxActiveCount, this.activeCount);
  }

  private deactivate(id: string): void {
    const sandbox = this.sandboxes.get(id);
    if (!sandbox || sandbox.stopped) return;
    sandbox.stopped = true;
    this.activeCount = Math.max(0, this.activeCount - 1);
  }

  async createSandbox(opts: {
    machineType?: string;
    ttlSeconds: number;
    labels: Record<string, string>;
    env?: Record<string, string>;
  }): Promise<SandboxHandle> {
    this.nextId += 1;
    const id = `sb-${this.nextId}`;
    this.activate();
    this.sandboxes.set(id, {
      id,
      machineType: opts.machineType ?? "small",
      stopped: false,
      deleted: false,
      checkResults: [...this.initialCheckResults],
      checkIndex: 0,
      patchText: this.defaultPatch,
      numstat: this.defaultNumstat,
      state: {
        gitSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        treeHash: "tree-hash",
        serviceManifestHash: "service-hash",
      },
      labels: { ...opts.labels },
    });
    return { id, machineType: opts.machineType ?? "small" };
  }

  async uploadDir(_sandboxId: string, _localDir: string, _remoteDir: string): Promise<void> {}

  async exec(sandboxId: string, command: string): Promise<ExecResult> {
    this.execCalls.push(command);
    const sandbox = this.sandboxes.get(sandboxId);
    if (!sandbox) return execResult(1, "", "unknown sandbox");
    if (command === "git rev-parse HEAD") return execResult(0, `${sandbox.state.gitSha}\n`);
    if (command.includes("python3 -")) return execResult(0, `${JSON.stringify(sandbox.state)}\n`);
    if (command.includes("--name-only")) return execResult(0, this.protectedDiffOutput);
    if (command.includes("--numstat")) return execResult(0, sandbox.numstat);
    if (command.includes("git diff --binary")) return execResult(0, sandbox.patchText);
    if (command.includes("git apply")) return execResult(0);
    if (command.includes("git add -N")) return execResult(0);
    if (command.includes("verify.sh")) return execResult(0, this.verifyStdout);
    if (command.includes("setup.sh")) return execResult(0);
    if (command.includes("check.sh")) {
      const exitCode = sandbox.checkResults[sandbox.checkIndex] ?? 0;
      sandbox.checkIndex += 1;
      return execResult(exitCode);
    }
    return execResult(0);
  }

  async prompt(opts: {
    sandboxId: string;
    text: string;
    conversationId?: string;
    newConversation?: boolean;
    timeoutMs?: number;
  }): Promise<PromptResult> {
    this.promptCalls.push({
      sandboxId: opts.sandboxId,
      text: opts.text,
      ...(opts.conversationId !== undefined ? { conversationId: opts.conversationId } : {}),
    });
    return {
      promptId: `prompt-${this.promptCalls.length}`,
      conversationId: opts.conversationId ?? `conversation-${opts.sandboxId}`,
      status: "finished",
      durationMs: 1,
    };
  }

  async stop(sandboxId: string): Promise<void> {
    this.deactivate(sandboxId);
  }

  async fork(opts: {
    sourceSandboxId: string;
    idempotencyKey: string;
    ttlSeconds: number;
    labels: Record<string, string>;
    machineType?: string;
  }): Promise<SandboxHandle> {
    const source = this.sandboxes.get(opts.sourceSandboxId);
    if (!source || !source.stopped) throw new Error("mock fork source is not stopped");
    this.forkCalls += 1;
    this.forkKeys.push(opts.idempotencyKey);
    this.nextId += 1;
    const id = `sb-${this.nextId}`;
    this.activate();
    this.sandboxes.set(id, {
      ...source,
      id,
      machineType: opts.machineType ?? source.machineType,
      stopped: false,
      deleted: false,
      checkResults: [...source.checkResults],
      state: { ...source.state },
      labels: { ...opts.labels },
    });
    return { id, machineType: opts.machineType ?? source.machineType };
  }

  async deleteSandbox(sandboxId: string): Promise<void> {
    this.deactivate(sandboxId);
    const sandbox = this.sandboxes.get(sandboxId);
    if (sandbox) sandbox.deleted = true;
  }

  async listByLabel(labels: Record<string, string>): Promise<SandboxHandle[]> {
    return [...this.sandboxes.values()]
      .filter((sandbox) => Object.entries(labels).every(([key, value]) => sandbox.labels[key] === value))
      .map((sandbox) => ({ id: sandbox.id, machineType: sandbox.machineType }));
  }

  async listConversations(): Promise<{ id: string; lastHarness?: string; lastModel?: string; running: boolean }[]> {
    return [{ id: "conversation-sb-1", lastHarness: "mock-harness", lastModel: "mock-model", running: false }];
  }

  async downloadEvents(sandboxId: string, outPath: string): Promise<void> {
    await writeFile(outPath, `${JSON.stringify({ type: "mock", sandboxId })}\n`, "utf8");
  }

  async getSandboxTokenUsage(): Promise<{ input: number; output: number; cacheRead: number; cacheWrite: number }> {
    return { input: 11, output: 7, cacheRead: 3, cacheWrite: 2 };
  }

  async getStatus(sandboxId: string): Promise<string> {
    const sandbox = this.sandboxes.get(sandboxId);
    if (!sandbox) return "deleted";
    if (sandbox.deleted) return "deleted";
    return sandbox.stopped ? "stopped" : "running";
  }

  async waitReady(): Promise<number> {
    return 1;
  }
}

function asBoatApi(mockBoat: MockBoat): BoatApi {
  return mockBoat as unknown as BoatApi;
}

function controlFor(mockBoat: MockBoat): SandboxControl {
  const boat = asBoatApi(mockBoat);
  return {
    create: (opts) => boat.createSandbox(opts),
    fork: (opts) => boat.fork(opts),
    waitReady: (sandboxId, timeoutMs) => boat.waitReady(sandboxId, timeoutMs),
    stop: (sandboxId) => boat.stop(sandboxId),
    delete: (sandboxId) => boat.deleteSandbox(sandboxId),
  };
}

async function createFixture(rootDir: string): Promise<string> {
  const fixtureDir = join(rootDir, "fixture");
  await mkdir(join(fixtureDir, "app", "src"), { recursive: true });
  await mkdir(join(fixtureDir, "hidden-tests"), { recursive: true });
  await mkdir(join(fixtureDir, "strategies"), { recursive: true });
  await writeFile(join(fixtureDir, "app", "src", "index.ts"), "export const value = 'old';\n");
  await writeFile(join(fixtureDir, "setup.sh"), "exit 0\n");
  await writeFile(join(fixtureDir, "check.sh"), "exit 1\n");
  await writeFile(join(fixtureDir, "verify.sh"), "printf '%s\\n' '{\"pass\":true,\"detail\":\"ok\"}'\n");
  await writeFile(join(fixtureDir, "prompt.md"), "Fix the fixture.\n");
  await writeFile(join(fixtureDir, "hidden-tests", "hidden.test"), "hidden\n");
  await writeFile(join(fixtureDir, "strategies", "minimal-patch.md"), "Use the minimal patch.\n");
  await writeFile(join(fixtureDir, "strategies", "root-cause.md"), "Find the root cause.\n");
  await writeFile(join(fixtureDir, "strategies", "test-first.md"), "Write a test first.\n");
  await writeFile(join(fixtureDir, "strategies", "unguided.md"), "Continue.\n");
  return fixtureDir;
}

async function testTamperDetection(scratch: string): Promise<void> {
  const fixtureDir = await createFixture(join(scratch, "tamper-fixture-root"));
  const patch = "diff --git a/tests/hidden.test.ts b/tests/hidden.test.ts\nindex abc..def 100644\n--- a/tests/hidden.test.ts\n+++ b/tests/hidden.test.ts\n@@ -1 +1 @@\n-old\n+new\n";
  assert.deepEqual(protectedPathsInPatch(patch), ["tests/hidden.test.ts"]);
  const quotedSpacePatch = 'diff --git "a/tests/foo\\040bar.ts" "b/tests/foo\\040bar.ts"\n';
  assert.deepEqual(protectedPathsInPatch(quotedSpacePatch), ["tests/foo bar.ts"]);
  const mockBoat = new MockBoat();
  let forkAttempts = 0;
  const control = controlFor(mockBoat);
  const result = await verifyBranch({
    boat: asBoatApi(mockBoat),
    sandboxControl: {
      ...control,
      fork: async (opts) => {
        forkAttempts += 1;
        return control.fork(opts);
      },
    },
    fixtureDir,
    sourceSandboxId: "sb-unused",
    patchText: patch,
    runId: "fk-smoke-tamper",
    branchIndex: 1,
  });
  assert.equal(result.verdict, "rejected_test_tampering");
  assert.equal(forkAttempts, 0, "tampering must be rejected before creating/running a verification sandbox");
  console.log("smoke: tamper detection rejects tests/ patch before verification sandbox creation");
}

async function testBaselinePassAborts(scratch: string): Promise<void> {
  const fixtureDir = await createFixture(join(scratch, "baseline-fixture-root"));
  const mockBoat = new MockBoat();
  mockBoat.initialCheckResults = [0];
  const control = controlFor(mockBoat);
  await assert.rejects(
    prepareFixtureSandbox(fixtureDir, { run: "fk-smoke-baseline" }, {
      boat: asBoatApi(mockBoat),
      sandboxControl: control,
      ttlSeconds: 60,
      installSignalHandlers: false,
    }),
    BaselineReproductionError,
  );
  assert.equal([...mockBoat.sandboxes.values()].every((sandbox) => sandbox.deleted), true, "aborted baseline source must be cleaned up");
  console.log("smoke: baseline-pass abort throws and cleans up the source sandbox");
}

async function testConcurrencyCapWithFakeTimers(scratch: string): Promise<void> {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-13T00:00:00.000Z") });
  try {
    const mockBoat = new MockBoat();
    const controller = new SandboxSafetyController({
      boat: asBoatApi(mockBoat),
      dataDir: join(scratch, "cap-data"),
      runId: "fk-smoke-cap",
      installSignalHandlers: false,
    });
    let completed = false;
    // Hold 300s (mock) per op: all 10 paced creates (6s apart) land while every
    // earlier op still holds its slot, so the 8-slot cap is exercised
    // deterministically — no stop can complete before all creates are attempted.
    const operations = Array.from({ length: 10 }, async () => {
      const sandbox = await controller.create({ machineType: "small", ttlSeconds: 60, labels: { role: "cap-test" } });
      await new Promise<void>((resolvePromise) => setTimeout(resolvePromise, 300_000));
      await controller.stop(sandbox.id);
    });
    const allDone = (async () => {
      const results = await Promise.allSettled(operations);
      completed = true;
      return results;
    })();
    for (let elapsed = 0; elapsed < 900_000 && !completed; elapsed += 250) {
      mock.timers.tick(250);
      await new Promise<void>((resolvePromise) => setImmediate(resolvePromise));
    }
    if (!completed) {
      // Restore real timers so still-pending operations can settle; then surface
      // per-operation errors instead of the generic "did not complete" assertion.
      mock.timers.reset();
      await Promise.race([allDone, new Promise<void>((resolvePromise) => setTimeout(resolvePromise, 3_000))]);
    }
    const results = await allDone;
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    assert.deepEqual(
      rejected.map((r) => String(r.reason)),
      [],
      "cap-test operations must all succeed; first error follows",
    );
    assert.equal(completed, true, "cap test operations did not complete under fake timers");
    assert.equal(mockBoat.maxActiveCount <= 8, true, `concurrency cap exceeded: ${mockBoat.maxActiveCount}`);
    assert.equal(mockBoat.maxActiveCount, 8, "cap test should actually exercise the cap");
    const teardownErrors = await controller.teardown();
    controller.deactivate();
    assert.deepEqual(teardownErrors, []);
    console.log("smoke: concurrency cap never exceeded under 10 competing starts (fake timers)");
  } finally {
    mock.timers.reset();
  }
}

async function testPrimeTamperAbortsBeforeForks(scratch: string): Promise<void> {
  const fixtureDir = await createFixture(join(scratch, "prime-tamper-fixture-root"));
  const mockBoat = new MockBoat();
  mockBoat.protectedDiffOutput = "tests/visible.test.js\0";
  let fakeNow = Date.parse("2026-12-13T00:30:00.000Z");
  await assert.rejects(
    runExperiment({
      fixtureDir,
      task: "smoke-task",
      arm: "unguided",
      branchFactor: 1,
      rep: 1,
      runId: "fk-smoke-prime-tamper",
      dataDir: join(scratch, "prime-tamper-data"),
      machineType: "small",
      ttlSeconds: 600,
      boat: asBoatApi(mockBoat),
      now: () => fakeNow,
      sleepFn: async (ms) => {
        fakeNow += ms;
      },
      installSignalHandlers: false,
    }),
    /prime turn touched protected test\/verification path/,
  );
  assert.equal(mockBoat.forkCalls, 0, "prime-turn tampering must be rejected before branch forks are created");
  assert.equal([...mockBoat.sandboxes.values()].every((sandbox) => sandbox.deleted), true, "prime-tamper source must be cleaned up");
  console.log("smoke: prime-turn test tampering aborts before any branch fork");
}

async function testHappyPathRun(scratch: string): Promise<void> {
  const fixtureDir = await createFixture(join(scratch, "run-fixture-root"));
  const mockBoat = new MockBoat();
  let fakeNow = Date.parse("2026-12-13T01:00:00.000Z");
  const dataDir = join(scratch, "run-data");
  const manifest = await runExperiment({
    fixtureDir,
    task: "smoke-task",
    arm: "diverse",
    branchFactor: 2,
    rep: 1,
    runId: "fk-smoke-run",
    dataDir,
    machineType: "small",
    ttlSeconds: 600,
    promptTimeoutMs: 1000,
    verifyTimeoutMs: 1000,
    boat: asBoatApi(mockBoat),
    now: () => fakeNow,
    sleepFn: async (ms) => {
      fakeNow += ms;
    },
    installSignalHandlers: false,
  });
  assert.equal(manifest.branches.length, 2);
  assert.equal(manifest.branches.every((branch) => branch.verdict === "pass"), true);
  assert.equal(manifest.branches.every((branch) => branch.initialHashMatch === true), true);
  assert.equal(manifest.branches.every((branch) => typeof branch.eventsPath === "string"), true);
  assert.equal(manifest.branches.every((branch) => (branch.tokens?.input ?? 0) > 0), true);
  assert.equal(manifest.branches.every((branch) => typeof branch.vmSeconds === "number"), true);
  assert.equal(manifest.branches.every((branch) => typeof branch.finalTreeHash === "string"), true);
  assert.equal(manifest.harness, "mock-harness");
  assert.equal(mockBoat.forkKeys.length, 4, "expected two branch forks plus two verification forks");
  assert.equal(mockBoat.forkKeys.every((key) => /^fk-smoke-run-\d+-\d+$/.test(key)), true, `nonconforming fork keys: ${mockBoat.forkKeys.join(",")}`);
  assert.equal(
    mockBoat.execCalls.some((command) => command.includes("git diff --binary") && command.includes("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")),
    true,
    "patch capture must diff against the checkpoint commit so committed and uncommitted prime state is not reapplied",
  );
  assert.equal(
    mockBoat.execCalls.some((command) => command.includes("forkatlas-checkpoint")),
    true,
    "checkpoint must commit the post-prime worktree before hashing and branching",
  );
  assert.equal(mockBoat.maxActiveCount <= 8, true);
  assert.equal([...mockBoat.sandboxes.values()].every((sandbox) => sandbox.deleted), true, "happy path leaked a sandbox");
  const persistedManifest = JSON.parse(await readFile(join(dataDir, "runs", "fk-smoke-run", "manifest.json"), "utf8")) as { branches?: unknown[] };
  assert.equal(persistedManifest.branches?.length, 2);
  console.log("smoke: mocked end-to-end run passes, verifies branches, writes manifest, and tears down all sandboxes");
}

async function main(): Promise<void> {
  const scratch = await mkdtemp(join(tmpdir(), "forkatlas-smoke-"));
  try {
    assert.equal(redactString("token bx_123456789abcdef"), "token [REDACTED_SECRET]");
    console.log("smoke: redaction covers boat token shape");
    await testTamperDetection(scratch);
    await testBaselinePassAborts(scratch);
    await testConcurrencyCapWithFakeTimers(scratch);
    await testPrimeTamperAbortsBeforeForks(scratch);
    await testHappyPathRun(scratch);
    console.log("SMOKE PASS");
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => undefined);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
