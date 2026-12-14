// Interface contract for the Boat SDK wrapper.
// Lane A implements the bodies. Lane C consumes this surface only.
// Do not change signatures without updating both lanes.

import { randomUUID } from "node:crypto";
import { createWriteStream, readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import {
  BoatApi,
  Configuration,
  execCommand,
  pushDir,
  runCommand,
  waitUntilReady,
  type CreateSandboxRequest,
  type ForkRequest,
} from "@boatdev/sdk";

import {
  countStarts,
  defaultStartsLedgerPath,
  loadStartsLedger,
  msUntilStartAllowed,
  saveStartsLedger,
  utcDayOf,
  withStartRecorded,
} from "./cost.js";
import { SAFETY, type TokenUsage } from "./types.js";

export type SandboxHandle = {
  id: string;
  machineType: string;
};

export type PromptResult = {
  promptId: string;
  conversationId: string;
  status: "finished" | "failed" | "interrupted" | "timeout";
  durationMs: number;
};

export type ExecResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveAuth(): { token: string; basePath: string | undefined } {
  const envToken = process.env.BOAT_API_KEY;
  if (envToken) {
    return { token: envToken, basePath: process.env.BOAT_BASE_URL };
  }
  const candidates = [
    join(homedir(), ".config", "ascii", "boat", "config.json"),
    join(homedir(), "Library", "Application Support", "ascii", "boat", "config.json"),
  ];
  for (const filePath of candidates) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(filePath, "utf8"));
    } catch {
      continue;
    }
    const config = parsed as { token?: unknown; api_url?: unknown };
    if (typeof config.token === "string" && config.token.length > 0) {
      let basePath: string | undefined;
      if (typeof config.api_url === "string" && config.api_url.length > 0) {
        const root = config.api_url.replace(/\/+$/, "");
        basePath = root.endsWith("/api/v1") ? root : `${root}/api/v1`;
      }
      return { token: config.token, basePath };
    }
  }
  throw new Error(
    "Boat API token not found: set BOAT_API_KEY, or sign in with the Boat CLI so a token exists in ~/.config/ascii/boat/config.json",
  );
}

let cachedApi: BoatApi | null = null;

function api(): BoatApi {
  if (!cachedApi) {
    const auth = resolveAuth();
    cachedApi = new BoatApi(
      new Configuration({
        accessToken: auth.token,
        ...(auth.basePath ? { basePath: auth.basePath } : {}),
      }),
    );
  }
  return cachedApi;
}

// Starts are serialized through this chain so concurrent fork calls cannot
// slip under the pacing window by racing the module-level timestamp.
let startChain: Promise<unknown> = Promise.resolve();
let lastStartAtMs = 0;

function serializeStart<T>(fn: () => Promise<T>): Promise<T> {
  const run = startChain.then(fn);
  startChain = run.catch(() => undefined);
  return run;
}

function gateStart(kind: "create" | "fork"): Promise<void> {
  return serializeStart(async () => {
    const wait = msUntilStartAllowed(lastStartAtMs, Date.now(), SAFETY.minPacingMsBetweenStarts);
    if (wait > 0) await sleep(wait);
    const ledgerPath = defaultStartsLedgerPath();
    const dayUtc = utcDayOf(Date.now());
    const ledger = loadStartsLedger(ledgerPath);
    const count = countStarts(ledger, dayUtc);
    if (count >= SAFETY.maxStartsPerUtcDay) {
      throw new Error(
        `forkatlas safety cap: ${count} sandbox starts already recorded on UTC day ${dayUtc}; ` +
          `the hard limit is ${SAFETY.maxStartsPerUtcDay}/day (SPEC section 3). Refusing ${kind}. ` +
          `Wait for the next UTC day; do not edit data/.starts-ledger.json to bypass this.`,
      );
    }
    saveStartsLedger(ledgerPath, withStartRecorded(ledger, dayUtc));
    lastStartAtMs = Date.now();
  });
}

/** Create a sandbox. Applies run labels + ttl + idempotency semantics. */
export async function createSandbox(opts: {
  machineType?: string;
  ttlSeconds: number;
  labels: Record<string, string>;
  env?: Record<string, string>;
}): Promise<SandboxHandle> {
  await gateStart("create");
  const machineType = opts.machineType ?? "default";
  const request: CreateSandboxRequest = {
    type: machineType as CreateSandboxRequest["type"],
    ttlSeconds: opts.ttlSeconds,
    labels: opts.labels,
    ...(opts.env ? { env: opts.env } : {}),
  };
  const res = await api().create({
    idempotencyKey: randomUUID(),
    createSandboxRequest: request,
  });
  return { id: res.sandbox.id, machineType: res.sandbox.type ?? machineType };
}

/** Upload a local directory tree into the sandbox at remoteDir. */
export async function uploadDir(
  sandboxId: string,
  localDir: string,
  remoteDir: string,
): Promise<void> {
  // pushDir tars the whole directory; when localDir is itself a git checkout
  // root it instead ships only git-visible files (gitignore-respecting).
  await pushDir(api(), sandboxId, localDir, remoteDir);
}

// The sync command endpoint caps timeoutSeconds at 600; longer timeouts run
// detached so the server does not kill the command early.
const SYNC_TIMEOUT_CAP_MS = 590_000;

async function execLong(
  sandboxId: string,
  command: string,
  cwd: string | undefined,
  timeoutMs: number,
): Promise<ExecResult> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("forkatlas exec timeout")), timeoutMs);
  let stdout = "";
  let stderr = "";
  let processId: number | undefined;
  try {
    for await (const frame of runCommand(api(), sandboxId, command, {
      cwd,
      signal: controller.signal,
    })) {
      if (frame.type === "started" && typeof frame.processId === "number") {
        processId = frame.processId;
      } else if (frame.type === "stdout") {
        stdout += String(frame.data ?? "");
      } else if (frame.type === "stderr") {
        stderr += String(frame.data ?? "");
      } else if (frame.type === "exit") {
        const code = frame.exitCode;
        return {
          exitCode: typeof code === "number" ? code : -1,
          stdout,
          stderr,
          durationMs: Date.now() - started,
        };
      } else if (frame.type === "error") {
        throw new Error(
          `exec detached command error: ${String(frame.message ?? frame.error ?? "unknown")}`,
        );
      }
    }
    throw new Error("exec detached command ended without an exit frame");
  } catch (e) {
    if (controller.signal.aborted) {
      if (processId !== undefined) {
        await api()
          .stopCommand({ sandboxId, processId })
          .catch(() => undefined);
      }
      return { exitCode: -1, stdout, stderr, durationMs: Date.now() - started };
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Run a shell command in the sandbox. Times out after timeoutMs -> exitCode -1. */
export async function exec(
  sandboxId: string,
  command: string,
  opts?: { cwd?: string; timeoutMs?: number },
): Promise<ExecResult> {
  const timeoutMs = opts?.timeoutMs ?? 60_000;
  if (timeoutMs > SYNC_TIMEOUT_CAP_MS) {
    return execLong(sandboxId, command, opts?.cwd, timeoutMs);
  }
  const started = Date.now();
  const timeoutSeconds = Math.max(1, Math.ceil(timeoutMs / 1000));
  const res = await execCommand(api(), sandboxId, command, opts?.cwd, timeoutSeconds);
  if (res.type !== "command.finished") {
    throw new Error(`exec: unexpected response type "${res.type}" for a synchronous command`);
  }
  return {
    exitCode: res.timedOut ? -1 : (res.exitCode ?? -1),
    stdout: res.stdout,
    stderr: res.stderr,
    durationMs: Date.now() - started,
  };
}

/** Start or continue a conversation with a prompt. Returns when the turn completes. */
export async function prompt(opts: {
  sandboxId: string;
  text: string;
  conversationId?: string;
  newConversation?: boolean;
  provider?: string;
  model?: string;
  timeoutMs?: number;
}): Promise<PromptResult> {
  if (opts.newConversation && opts.conversationId) {
    throw new Error("prompt: conversationId and newConversation are mutually exclusive");
  }
  const started = Date.now();
  const timeoutMs = opts.timeoutMs ?? SAFETY.branchPromptTimeoutMs;
  const res = await api().prompt({
    sandboxId: opts.sandboxId,
    promptRequest: {
      prompt: opts.text,
      ...(opts.conversationId ? { conversationId: opts.conversationId } : {}),
      ...(opts.newConversation ? { _new: true } : {}),
      ...(opts.provider ? { provider: opts.provider as never } : {}),
      ...(opts.model ? { model: opts.model } : {}),
    },
  });
  const promptId = res.promptId;
  let conversationId = res.conversationId ?? "";
  const deadline = started + timeoutMs;
  for (;;) {
    const run = (await api().promptRunStatus({ sandboxId: opts.sandboxId, promptId })).promptRun;
    if (!conversationId && run.conversationId) conversationId = run.conversationId;
    if (run.status === "finished" || run.status === "failed" || run.status === "interrupted") {
      return {
        promptId,
        conversationId,
        status: run.status,
        durationMs: Date.now() - started,
      };
    }
    if (Date.now() >= deadline) {
      return { promptId, conversationId, status: "timeout", durationMs: Date.now() - started };
    }
    await sleep(2000);
  }
}

/** Stop a sandbox (takes exact snapshot). */
export async function stop(sandboxId: string): Promise<void> {
  await api().stop({ sandboxId, stopRequest: { exact: true } });
  const deadline = Date.now() + 10 * 60_000;
  for (;;) {
    const sandbox = (await api().get({ sandboxId })).sandbox;
    if (sandbox.state === "archived") return;
    if (sandbox.state === "error" || sandbox.state === "cancelled") {
      throw new Error(`stop: sandbox ${sandboxId} entered state ${sandbox.state} while stopping`);
    }
    if (sandbox.stop?.status === "failed") {
      throw new Error(
        `stop: the stop operation of sandbox ${sandboxId} failed: ${sandbox.stop.error ?? "no reason given"}`,
      );
    }
    if (Date.now() >= deadline) {
      throw new Error(`stop: timed out waiting for sandbox ${sandboxId} to archive`);
    }
    await sleep(2500);
  }
}

/** Fork a stopped sandbox. Returns new sandbox handle. */
export async function fork(opts: {
  sourceSandboxId: string;
  idempotencyKey: string;
  ttlSeconds: number;
  labels: Record<string, string>;
  machineType?: string;
}): Promise<SandboxHandle> {
  if (opts.ttlSeconds > SAFETY.forkTtlSeconds) {
    throw new Error(
      `forkatlas safety: fork ttlSeconds must be <= ${SAFETY.forkTtlSeconds} (SPEC section 3), got ${opts.ttlSeconds}`,
    );
  }
  await gateStart("fork");
  const request: ForkRequest = {
    ttlSeconds: opts.ttlSeconds,
    labels: opts.labels,
    ...(opts.machineType ? { type: opts.machineType as ForkRequest["type"] } : {}),
  };
  const res = await api().fork({
    sandboxId: opts.sourceSandboxId,
    idempotencyKey: opts.idempotencyKey,
    forkRequest: request,
  });
  const id = res.sandbox?.id ?? res.id;
  let machineType = res.sandbox?.type ?? opts.machineType;
  if (!machineType) {
    machineType = (await api().get({ sandboxId: id })).sandbox.type ?? "default";
  }
  return { id, machineType };
}

/** Delete a sandbox permanently (teardown of failed/invalid branches). */
export async function deleteSandbox(sandboxId: string): Promise<void> {
  await api().deleteSandbox({ sandboxId, xAsciiConfirmDelete: sandboxId });
}

/** List sandboxes matching a label selector, for kill-switch + inventory. */
export async function listByLabel(
  labels: Record<string, string>,
): Promise<SandboxHandle[]> {
  const selector = Object.entries(labels).map(([key, value]) => `${key}=${value}`);
  const out: SandboxHandle[] = [];
  let cursor: string | null | undefined;
  do {
    const res = await api().sandboxes({
      label: selector,
      limit: 100,
      ...(cursor ? { cursor } : {}),
    });
    for (const sandbox of res.sandboxes) {
      out.push({ id: sandbox.id, machineType: sandbox.type ?? "default" });
    }
    cursor = res.pageInfo?.hasMore ? res.pageInfo.nextCursor : null;
  } while (cursor);
  return out;
}

/** List conversation ids on a sandbox. */
export async function listConversations(
  sandboxId: string,
): Promise<{ id: string; lastHarness?: string; lastModel?: string; running: boolean }[]> {
  const res = await api().conversations({ sandboxId });
  return res.conversations.map((c) => ({
    id: c.id,
    ...(c.lastHarness != null ? { lastHarness: c.lastHarness } : {}),
    ...(c.lastModel != null ? { lastModel: c.lastModel } : {}),
    running: c.running,
  }));
}

/** Download the full NDJSON event stream for a sandbox to a local file. */
export async function downloadEvents(
  sandboxId: string,
  outPath: string,
): Promise<void> {
  await mkdir(dirname(outPath), { recursive: true });
  const stream = createWriteStream(outPath);
  try {
    let cursor: string | null | undefined;
    do {
      const res = await api().events({
        sandboxId,
        limit: 100,
        sort: "asc",
        ...(cursor ? { cursor } : {}),
      });
      for (const event of res.events) {
        // SandboxEvent parsing spreads the raw payload, so re-serialization is lossless.
        if (!stream.write(JSON.stringify(event) + "\n")) {
          await new Promise<void>((resolve) => stream.once("drain", resolve));
        }
      }
      cursor = res.pageInfo?.hasMore ? res.pageInfo.nextCursor : null;
    } while (cursor);
  } finally {
    await new Promise<void>((resolve, reject) => {
      stream.end((err?: Error | null) => (err ? reject(err) : resolve()));
    });
  }
}

/** Per-sandbox token usage for a UTC day (yyyy-mm-dd), from GET /ai-usage. */
export async function getSandboxTokenUsage(
  sandboxId: string,
  dayUtc: string,
): Promise<TokenUsage> {
  const dayStartMs = Date.parse(`${dayUtc}T00:00:00Z`);
  if (!Number.isFinite(dayStartMs) || !/^\d{4}-\d{2}-\d{2}$/.test(dayUtc)) {
    throw new Error(`getSandboxTokenUsage: dayUtc must be yyyy-mm-dd, got "${dayUtc}"`);
  }
  const zero: TokenUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const nowMs = Date.now();
  const todayStartMs = Date.parse(`${utcDayOf(nowMs)}T00:00:00Z`);
  const daysBack = Math.floor((todayStartMs - dayStartMs) / (24 * 3600 * 1000)) + 1;
  if (daysBack <= 0) return zero;
  const res = await api().getSandboxAiUsage({ sandboxId, days: daysBack });
  const totals: TokenUsage = { ...zero };
  for (const row of res.usage) {
    if (row.day instanceof Date && row.day.toISOString().slice(0, 10) === dayUtc) {
      totals.input += row.inputTokens;
      totals.output += row.outputTokens;
      totals.cacheRead += row.cacheReadTokens;
      totals.cacheWrite += row.cacheWriteTokens;
    }
  }
  return totals;
}

/** Current sandbox lifecycle status string. */
export async function getStatus(sandboxId: string): Promise<string> {
  return (await api().get({ sandboxId })).sandbox.state;
}

/** Wait until sandbox is ready. Returns ready latency ms. */
export async function waitReady(
  sandboxId: string,
  timeoutMs?: number,
): Promise<number> {
  const started = Date.now();
  await waitUntilReady(
    api(),
    sandboxId,
    timeoutMs !== undefined ? { timeoutMs } : undefined,
  );
  return Date.now() - started;
}

const TOKEN_LOG_PYTHON = String.raw`
import glob, json, os, sys
totals = {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0}
home = os.path.expanduser("~")
for path in glob.glob(os.path.join(home, ".claude", "projects", "**", "*.jsonl"), recursive=True):
    try:
        with open(path) as fh:
            for line in fh:
                try:
                    row = json.loads(line)
                except Exception:
                    continue
                usage = (row.get("message") or {}).get("usage") or row.get("usage")
                if not isinstance(usage, dict):
                    continue
                totals["input"] += int(usage.get("input_tokens") or 0)
                totals["output"] += int(usage.get("output_tokens") or 0)
                totals["cacheRead"] += int(usage.get("cache_read_input_tokens") or 0)
                totals["cacheWrite"] += int(usage.get("cache_creation_input_tokens") or 0)
    except Exception:
        continue
print(json.dumps(totals))
`;

export async function getSandboxTokenUsageFromLogs(
  sandboxId: string,
): Promise<{ input: number; output: number; cacheRead: number; cacheWrite: number }> {
  const encoded = Buffer.from(TOKEN_LOG_PYTHON, "utf8").toString("base64");
  const result = await exec(
    sandboxId,
    `echo ${encoded} | base64 -d | python3 -`,
    { timeoutMs: 60_000 },
  );
  if (result.exitCode !== 0) {
    return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  }
  const lines = result.stdout.trim().split(/\r?\n/).filter((line) => line.trim().length > 0);
  const last = lines[lines.length - 1];
  if (!last) return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  try {
    const parsed = JSON.parse(last) as { input?: number; output?: number; cacheRead?: number; cacheWrite?: number };
    return {
      input: parsed.input ?? 0,
      output: parsed.output ?? 0,
      cacheRead: parsed.cacheRead ?? 0,
      cacheWrite: parsed.cacheWrite ?? 0,
    };
  } catch {
    return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  }
}

export async function getCommandHistory(sandboxId: string): Promise<unknown[]> {
  const all: unknown[] = [];
  let cursor: string | undefined;
  for (;;) {
    const hist = await api().commandHistory({ sandboxId, ...(cursor ? { cursor } : {}) } as { sandboxId: string; cursor?: string });
    const cmds = (hist as { commands?: unknown[] }).commands ?? [];
    if (Array.isArray(cmds)) all.push(...cmds);
    const next = (hist as { nextCursor?: string | null }).nextCursor;
    if (!next || !Array.isArray(cmds) || cmds.length === 0) break;
    cursor = next;
    if (all.length > 2000) break;
  }
  return all;
}

export async function getLimits(): Promise<Record<string, unknown>> {
  return (await api().limits()) as unknown as Record<string, unknown>;
}
