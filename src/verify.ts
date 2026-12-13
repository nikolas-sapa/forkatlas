import { copyFile, cp, mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { SandboxHandle } from "./boat.js";
import type { Verdict, VerdictJson } from "./types.js";
import { errorMessage, redactString, shellQuote, truncateText, withTempDir } from "./util.js";

export type BoatApi = typeof import("./boat.js");

export type VerificationBoat = Pick<BoatApi, "exec" | "uploadDir">;

export type VerificationSandboxControl = {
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

export type VerifyBranchOptions = {
  boat: VerificationBoat;
  sandboxControl: VerificationSandboxControl;
  fixtureDir: string;
  sourceSandboxId: string;
  patchText: string;
  runId: string;
  branchIndex: number;
  machineType?: string;
  ttlSeconds?: number;
  timeoutMs?: number;
  attempt?: number;
  labels?: Record<string, string>;
  remoteAppDir?: string;
  remoteFixtureDir?: string;
  now?: () => number;
};

export type VerifyBranchResult = {
  verdict: Verdict;
  detail: string;
  verificationSandboxId?: string;
  verifyStartMs: number;
  verifyEndMs: number;
};

function unquoteGitPath(path: string): string {
  const trimmed = path.trim();
  if (!trimmed.startsWith('"') || !trimmed.endsWith('"')) return trimmed;
  const body = trimmed.slice(1, -1);
  const bytes: number[] = [];
  const pushChar = (char: string): void => {
    for (const byte of Buffer.from(char, "utf8")) bytes.push(byte);
  };
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index] ?? "";
    if (char !== "\\") {
      pushChar(char);
      continue;
    }
    const next = body[index + 1];
    if (next === undefined) {
      pushChar("\\");
      continue;
    }
    const octal = body.slice(index + 1, index + 4);
    if (/^[0-7]{3}$/.test(octal)) {
      bytes.push(Number.parseInt(octal, 8));
      index += 3;
      continue;
    }
    const escapes: Record<string, string> = { a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "\\": "\\", '"': '"' };
    const decoded = escapes[next];
    if (decoded !== undefined) {
      for (const byte of Buffer.from(decoded, "utf8")) bytes.push(byte);
    } else {
      pushChar(next);
    }
    index += 1;
  }
  return Buffer.from(bytes).toString("utf8");
}

function stripGitPrefix(path: string, prefix: "a/" | "b/"): string {
  let unprefixed = path;
  if (unprefixed.startsWith(`"${prefix}`)) {
    unprefixed = `"${unprefixed.slice(prefix.length + 1)}`;
  } else if (unprefixed.startsWith(prefix)) {
    unprefixed = unprefixed.slice(prefix.length);
  }
  return unquoteGitPath(unprefixed).replace(/^\.\//, "");
}

export function pathsTouchedByPatch(patchText: string): string[] {
  const paths = new Set<string>();
  for (const line of patchText.split(/\r?\n/)) {
    if (!line.startsWith("diff --git ")) continue;
    const rest = line.slice("diff --git ".length);
    let oldPath: string | undefined;
    let newPath: string | undefined;
    const quoted = rest.match(/^("a\/(?:[^"\\]|\\.)*")\s+("b\/(?:[^"\\]|\\.)*")$/);
    if (quoted) {
      oldPath = stripGitPrefix(quoted[1] ?? "", "a/");
      newPath = stripGitPrefix(quoted[2] ?? "", "b/");
    } else {
      const separator = rest.indexOf(" b/");
      if (separator < 0) continue;
      oldPath = stripGitPrefix(rest.slice(0, separator), "a/");
      newPath = stripGitPrefix(rest.slice(separator + 1), "b/");
    }
    if (oldPath.length > 0 && oldPath !== "/dev/null") paths.add(oldPath);
    if (newPath.length > 0 && newPath !== "/dev/null") paths.add(newPath);
  }
  return [...paths].sort();
}

export function isProtectedPatchPath(path: string): boolean {
  const normalized = path.replaceAll("\\", "/").replace(/^\.\//, "");
  const segments = normalized.split("/").filter(Boolean);
  const basename = segments[segments.length - 1] ?? normalized;
  return segments.includes("tests") || basename === "check.sh" || basename.startsWith("verify");
}

export function protectedPathsInPatch(patchText: string): string[] {
  return pathsTouchedByPatch(patchText).filter(isProtectedPatchPath);
}

export function parseVerdictJson(stdout: string): VerdictJson | undefined {
  const candidates: VerdictJson[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("{") || !line.endsWith("}")) continue;
    try {
      const parsed = JSON.parse(line) as { pass?: unknown; detail?: unknown };
      if (typeof parsed.pass === "boolean") {
        candidates.push({
          pass: parsed.pass,
          detail: typeof parsed.detail === "string" ? parsed.detail : JSON.stringify(parsed.detail ?? ""),
        });
      }
    } catch {
      // Non-verdict output is permitted; exactly one verdict-shaped JSON line is not.
    }
  }
  return candidates.length === 1 ? candidates[0] : undefined;
}

function cleanDetail(value: string): string {
  return truncateText(redactString(value.trim()), 2000);
}

async function stageVerificationInputs(
  fixtureDir: string,
  patchText: string,
  stageDir: string,
): Promise<void> {
  const verifySource = join(fixtureDir, "verify.sh");
  const hiddenTestsSource = join(fixtureDir, "hidden-tests");
  await stat(verifySource);
  await stat(hiddenTestsSource);
  await mkdir(stageDir, { recursive: true });
  await copyFile(verifySource, join(stageDir, "verify.sh"));
  await cp(hiddenTestsSource, join(stageDir, "hidden-tests"), { recursive: true });
  await writeFile(join(stageDir, "branch.patch"), patchText, "utf8");
}

export async function verifyBranch(opts: VerifyBranchOptions): Promise<VerifyBranchResult> {
  const now = opts.now ?? Date.now;
  const verifyStartMs = now();
  const remoteFixtureDir = opts.remoteFixtureDir ?? "/home/user/workspace";
  const remoteAppDir = opts.remoteAppDir ?? `${remoteFixtureDir}/app`;
  const ttlSeconds = opts.ttlSeconds ?? 1800;
  const timeoutMs = opts.timeoutMs ?? 5 * 60 * 1000;
  let verificationSandboxId: string | undefined;
  let outcome: { verdict: Verdict; detail: string } | undefined;

  const protectedPaths = protectedPathsInPatch(opts.patchText);
  if (protectedPaths.length > 0) {
    outcome = {
      verdict: "rejected_test_tampering",
      detail: `patch touches protected test/verification path(s): ${protectedPaths.join(", ")}`,
    };
    return {
      ...outcome,
      verifyStartMs,
      verifyEndMs: now(),
    };
  }

  try {
    if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0 || ttlSeconds > 1800) {
      throw new Error(`safety invariant violation: verification ttlSeconds must be in 1..1800, got ${ttlSeconds}`);
    }

    const sandbox = await opts.sandboxControl.fork({
      sourceSandboxId: opts.sourceSandboxId,
      idempotencyKey: `${opts.runId}-${opts.branchIndex}-${1000 + (opts.attempt ?? 1)}`,
      ttlSeconds,
      labels: {
        ...(opts.labels ?? {}),
        branch: String(opts.branchIndex),
        role: "verification",
      },
      ...(opts.machineType !== undefined ? { machineType: opts.machineType } : {}),
    });
    verificationSandboxId = sandbox.id;
    await opts.sandboxControl.waitReady(sandbox.id, 120_000);

    await withTempDir("forkatlas-verify-stage-", async (stageDir) => {
      await stageVerificationInputs(opts.fixtureDir, opts.patchText, stageDir);
      await opts.boat.uploadDir(sandbox.id, stageDir, remoteFixtureDir);
    });

    if (opts.patchText.trim().length > 0) {
      const patchPath = `${remoteFixtureDir}/branch.patch`;
      const applyResult = await opts.boat.exec(
        sandbox.id,
        `git apply --whitespace=nowarn ${shellQuote(patchPath)}`,
        { cwd: remoteAppDir, timeoutMs: 60_000 },
      );
      if (applyResult.exitCode !== 0) {
        outcome = {
          verdict: "harness_error",
          detail: cleanDetail(`git apply failed (${applyResult.exitCode}): ${applyResult.stderr || applyResult.stdout}`),
        };
      }
    }

    if (outcome === undefined) {
      const hiddenTestsDir = `${remoteFixtureDir}/hidden-tests`;
      const verifyCommand = `APP_DIR=${shellQuote(remoteAppDir)} HIDDEN_TESTS_DIR=${shellQuote(hiddenTestsDir)} bash ./verify.sh`;
      const verifyResult = await opts.boat.exec(sandbox.id, verifyCommand, {
        cwd: remoteFixtureDir,
        timeoutMs,
      });
      const parsed = parseVerdictJson(verifyResult.stdout);
      if (parsed) {
        outcome = {
          verdict: parsed.pass ? "pass" : "fail",
          detail: cleanDetail(parsed.detail),
        };
      } else if (verifyResult.exitCode === -1) {
        outcome = {
          verdict: "timeout",
          detail: cleanDetail(`verify.sh timed out after ${timeoutMs}ms`),
        };
      } else {
        outcome = {
          verdict: "harness_error",
          detail: cleanDetail(
            `verify.sh did not emit exactly one verdict JSON line (exit ${verifyResult.exitCode}): ${verifyResult.stderr || verifyResult.stdout}`,
          ),
        };
      }
    }
  } catch (error) {
    outcome = {
      verdict: "harness_error",
      detail: cleanDetail(`verification harness error: ${errorMessage(error)}`),
    };
  }

  const teardownErrors: string[] = [];
  if (verificationSandboxId !== undefined) {
    try {
      await opts.sandboxControl.stop(verificationSandboxId);
    } catch (error) {
      teardownErrors.push(`stop failed: ${errorMessage(error)}`);
    }
    try {
      await opts.sandboxControl.delete(verificationSandboxId);
    } catch (error) {
      teardownErrors.push(`delete failed: ${errorMessage(error)}`);
    }
  }

  if (!outcome) {
    outcome = { verdict: "harness_error", detail: "verification ended without an outcome" };
  }
  if (teardownErrors.length > 0) {
    outcome = {
      verdict: outcome.verdict,
      detail: cleanDetail(`${outcome.detail}; verification teardown warning: ${teardownErrors.join("; ")}`),
    };
  }

  return {
    verdict: outcome.verdict,
    detail: outcome.detail,
    ...(verificationSandboxId !== undefined ? { verificationSandboxId } : {}),
    verifyStartMs,
    verifyEndMs: now(),
  };
}
