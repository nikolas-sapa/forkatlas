import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { MACHINE_RATES_USD_PER_HOUR, type TokenUsage } from "./types.js";

export function vmCostUsd(machineType: string, seconds: number): number {
  const rate = MACHINE_RATES_USD_PER_HOUR[machineType];
  if (rate === undefined) {
    throw new Error(
      `vmCostUsd: unknown machine type "${machineType}"; add its rate to MACHINE_RATES_USD_PER_HOUR in src/types.ts`,
    );
  }
  return (rate * seconds) / 3600;
}

type ModelTokenPrices = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
};

// ESTIMATES ONLY, per million tokens, USD. Public list prices circa late 2026,
// unverified against the actual Boat credential mix. This table exists so the
// cost oracle can abort a runaway run; it is not accurate enough for billing
// or published numbers. Verify against provider pricing before citing.
const MODEL_TOKEN_PRICES_USD_PER_MILLION: Record<string, ModelTokenPrices> = {
  "claude-opus-4.5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4": { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
  "claude-sonnet-4.5": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  "claude-sonnet-4": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  "claude-haiku-4.5": { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  "gpt-5.1-codex": { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25 },
  "gpt-5.1": { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25 },
  "gpt-5": { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25 },
  "gpt-5-mini": { input: 0.25, output: 2, cacheRead: 0.025, cacheWrite: 0.25 },
};

// Unknown models are priced at the worst rate in the table: the abort oracle
// must overestimate rather than underestimate, or the $50 abort threshold is
// meaningless for an unlisted model.
const CONSERVATIVE_FALLBACK_PRICES: ModelTokenPrices = Object.values(
  MODEL_TOKEN_PRICES_USD_PER_MILLION,
).reduce(
  (acc, p) => ({
    input: Math.max(acc.input, p.input),
    output: Math.max(acc.output, p.output),
    cacheRead: Math.max(acc.cacheRead, p.cacheRead),
    cacheWrite: Math.max(acc.cacheWrite, p.cacheWrite),
  }),
  { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
);

// Model ids are inconsistent across providers (claude-sonnet-4-5-20250929,
// anthropic/claude-sonnet-4.5, openrouter:anthropic/claude-haiku-4.5), so both
// table keys and lookup ids are reduced to alphanumerics and prefix-matched.
function alnum(id: string): string {
  return id.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function normalizeModelId(model: string): string {
  let m = model.trim().toLowerCase();
  const colon = m.lastIndexOf(":");
  if (colon !== -1) m = m.slice(colon + 1);
  const slash = m.lastIndexOf("/");
  if (slash !== -1) m = m.slice(slash + 1);
  m = m.replace(/-\d{8}$/, "");
  return alnum(m);
}

export function tokenPricesForModel(model: string): ModelTokenPrices {
  const normalized = normalizeModelId(model);
  const keys = Object.keys(MODEL_TOKEN_PRICES_USD_PER_MILLION).sort(
    (a, b) => alnum(b).length - alnum(a).length,
  );
  for (const key of keys) {
    const keyAlnum = alnum(key);
    if (normalized === keyAlnum || normalized.startsWith(keyAlnum)) {
      const hit = MODEL_TOKEN_PRICES_USD_PER_MILLION[key];
      if (hit) return hit;
    }
  }
  return CONSERVATIVE_FALLBACK_PRICES;
}

export function estimateTokensCostUsd(tokens: TokenUsage, model: string): number {
  const prices = tokenPricesForModel(model);
  return (
    (tokens.input * prices.input +
      tokens.output * prices.output +
      tokens.cacheRead * prices.cacheRead +
      tokens.cacheWrite * prices.cacheWrite) /
    1_000_000
  );
}

export type StartsLedger = {
  days: Record<string, number>;
};

export function utcDayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function emptyStartsLedger(): StartsLedger {
  return { days: {} };
}

export function countStarts(ledger: StartsLedger, dayUtc: string): number {
  return ledger.days[dayUtc] ?? 0;
}

export function withStartRecorded(ledger: StartsLedger, dayUtc: string): StartsLedger {
  const cutoff = utcDayOf(Date.parse(`${dayUtc}T00:00:00Z`) - 7 * 24 * 3600 * 1000);
  const days: Record<string, number> = {};
  for (const [day, n] of Object.entries(ledger.days)) {
    if (day >= cutoff) days[day] = n;
  }
  days[dayUtc] = (days[dayUtc] ?? 0) + 1;
  return { days };
}

export function loadStartsLedger(filePath: string): StartsLedger {
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return emptyStartsLedger();
    throw e;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      `starts ledger at ${filePath} is corrupt; refusing to guess the day's start count. Inspect or delete the file before running again.`,
    );
  }
  const days = (parsed as Partial<StartsLedger>)?.days;
  if (!days || typeof days !== "object") {
    throw new Error(`starts ledger at ${filePath} has an unexpected shape; refusing to use it.`);
  }
  const clean: Record<string, number> = {};
  for (const [day, n] of Object.entries(days)) {
    if (typeof n === "number" && Number.isFinite(n) && n > 0) clean[day] = n;
  }
  return { days: clean };
}

export function saveStartsLedger(filePath: string, ledger: StartsLedger): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(ledger, null, 2) + "\n", "utf8");
  renameSync(tmp, filePath);
}

export function defaultStartsLedgerPath(): string {
  return fileURLToPath(new URL("../data/.starts-ledger.json", import.meta.url));
}

export function msUntilStartAllowed(
  lastStartAtMs: number,
  nowMs: number,
  minPacingMs: number,
): number {
  return Math.max(0, lastStartAtMs + minPacingMs - nowMs);
}
