import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { MACHINE_RATES_USD_PER_HOUR } from "./types.js";
import type { BranchRecord, TokenUsage } from "./types.js";
import { errorMessage, redactString, utcDaysBetween, withTempDir, writeFileAtomic, writeJsonAtomic } from "./util.js";

export type BoatApi = typeof import("./boat.js");

export type LifecycleSample = {
  sandboxId: string;
  machineType: string;
  createdMs: number;
  readyMs?: number;
  stoppedMs?: number;
  deletedMs?: number;
  role?: string;
  branchIndex?: number;
};

export type UsageTotals = {
  vmSeconds: number;
  vmCostUsd: number;
};

export type WeightedTokenUsage = {
  usage: TokenUsage;
  weight: number;
};

export type WeightedLifecycleSample = {
  sample: LifecycleSample;
  weight: number;
};

export type BranchTelemetry = {
  eventsPath?: string;
  tokens?: TokenUsage;
  vmSeconds: number;
  vmCostUsd: number;
  errors: string[];
};

export function sumTokenUsage(usages: readonly TokenUsage[]): TokenUsage {
  const total: TokenUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (const usage of usages) {
    total.input += usage.input;
    total.output += usage.output;
    total.cacheRead += usage.cacheRead;
    total.cacheWrite += usage.cacheWrite;
  }
  return total;
}

export function sumWeightedTokenUsage(usages: readonly WeightedTokenUsage[]): TokenUsage {
  const total: TokenUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (const { usage, weight } of usages) {
    total.input += usage.input * weight;
    total.output += usage.output * weight;
    total.cacheRead += usage.cacheRead * weight;
    total.cacheWrite += usage.cacheWrite * weight;
  }
  return total;
}

export async function collectSandboxTokenUsage(
  boat: BoatApi,
  sandboxId: string,
  startMs: number,
  endMs: number,
): Promise<TokenUsage> {
  const usages: TokenUsage[] = [];
  for (const day of utcDaysBetween(startMs, endMs)) {
    usages.push(await boat.getSandboxTokenUsage(sandboxId, day));
  }
  const apiTotal = sumTokenUsage(usages);
  if (apiTotal.input + apiTotal.output + apiTotal.cacheRead + apiTotal.cacheWrite === 0) {
    // Direct-key (non-proxied) usage does not report to /ai-usage; fall back to
    // summing the harness session transcripts on the sandbox itself.
    try {
      return await boat.getSandboxTokenUsageFromLogs(sandboxId);
    } catch {
      return apiTotal;
    }
  }
  return apiTotal;
}

export function computeLifecycleUsage(samples: readonly LifecycleSample[], endMs = Date.now()): UsageTotals {
  let vmSeconds = 0;
  let vmCostUsd = 0;
  for (const sample of samples) {
    const stopMs = sample.stoppedMs ?? sample.deletedMs ?? endMs;
    const seconds = Math.max(0, stopMs - sample.createdMs) / 1000;
    const rate = MACHINE_RATES_USD_PER_HOUR[sample.machineType] ?? Math.max(...Object.values(MACHINE_RATES_USD_PER_HOUR));
    vmSeconds += seconds;
    vmCostUsd += (seconds * rate) / 3600;
  }
  return { vmSeconds, vmCostUsd };
}

export function combineUsageTotals(...totals: readonly UsageTotals[]): UsageTotals {
  return totals.reduce<UsageTotals>(
    (combined, total) => ({
      vmSeconds: combined.vmSeconds + total.vmSeconds,
      vmCostUsd: combined.vmCostUsd + total.vmCostUsd,
    }),
    { vmSeconds: 0, vmCostUsd: 0 },
  );
}

export async function downloadBranchEvents(opts: {
  boat: BoatApi;
  sandboxId: string;
  runDir: string;
  branchIndex: number;
}): Promise<string> {
  const relativePath = `events/${opts.branchIndex}.ndjson`;
  const finalPath = join(opts.runDir, relativePath);
  await withTempDir("forkatlas-events-", async (temporaryDir) => {
    const temporaryEventsPath = join(temporaryDir, "events.ndjson");
    await opts.boat.downloadEvents(opts.sandboxId, temporaryEventsPath);
    const raw = await readFile(temporaryEventsPath, "utf8").catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
      throw error;
    });
    await writeFileAtomic(finalPath, redactString(raw), { redact: false });
  });
  return relativePath;
}

export async function collectBranchTelemetry(opts: {
  boat: BoatApi;
  sandboxId: string;
  runDir: string;
  branchIndex: number;
  tokenWindowStartMs: number;
  tokenWindowEndMs: number;
  lifecycles: readonly LifecycleSample[];
  sharedLifecycles?: readonly WeightedLifecycleSample[];
  fixedTokenContributions?: readonly WeightedTokenUsage[];
  prefetchedTokens?: TokenUsage;
  skipEvents?: boolean;
  skipTokens?: boolean;
}): Promise<BranchTelemetry> {
  const errors: string[] = [];
  let eventsPath: string | undefined;
  if (opts.skipEvents !== true) {
    try {
      eventsPath = await downloadBranchEvents({
        boat: opts.boat,
        sandboxId: opts.sandboxId,
        runDir: opts.runDir,
        branchIndex: opts.branchIndex,
      });
    } catch (error) {
      errors.push(`event download failed: ${errorMessage(error)}`);
    }
  }

  let tokens: TokenUsage | undefined;
  if (opts.skipTokens !== true) {
    try {
      const ownUsage = opts.prefetchedTokens ?? await collectSandboxTokenUsage(
        opts.boat,
        opts.sandboxId,
        opts.tokenWindowStartMs,
        opts.tokenWindowEndMs,
      );
      tokens = sumWeightedTokenUsage([
        { usage: ownUsage, weight: 1 },
        ...(opts.fixedTokenContributions ?? []),
      ]);
    } catch (error) {
      errors.push(`token usage collection failed: ${errorMessage(error)}`);
    }
  }

  const directUsage = computeLifecycleUsage(opts.lifecycles, opts.tokenWindowEndMs);
  const sharedUsage = (opts.sharedLifecycles ?? []).map(({ sample, weight }) => {
    const usage = computeLifecycleUsage([sample], opts.tokenWindowEndMs);
    return { vmSeconds: usage.vmSeconds * weight, vmCostUsd: usage.vmCostUsd * weight };
  });
  const vm = combineUsageTotals(directUsage, ...sharedUsage);

  return {
    ...(eventsPath !== undefined ? { eventsPath } : {}),
    ...(tokens !== undefined ? { tokens } : {}),
    vmSeconds: vm.vmSeconds,
    vmCostUsd: vm.vmCostUsd,
    errors,
  };
}

export async function writeBranchRecord(runDir: string, record: BranchRecord): Promise<void> {
  await writeJsonAtomic(join(runDir, "branches", `${record.branchIndex}.json`), record);
}
