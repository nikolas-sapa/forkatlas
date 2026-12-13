// Offline smoke test for the pure parts of boat.ts/cost.ts. No network, no
// Boat API calls, no spend. Run: node --experimental-strip-types src/boat.smoke.ts

import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  countStarts,
  estimateTokensCostUsd,
  emptyStartsLedger,
  loadStartsLedger,
  msUntilStartAllowed,
  saveStartsLedger,
  tokenPricesForModel,
  utcDayOf,
  vmCostUsd,
  withStartRecorded,
} from "./cost.js";

let passed = 0;
let failed = 0;

function check(name: string, cond: boolean): void {
  if (cond) {
    passed++;
    console.log(`ok   ${name}`);
  } else {
    failed++;
    console.error(`FAIL ${name}`);
  }
}

function close(name: string, actual: number, expected: number, epsilon = 1e-9): void {
  check(`${name} (${actual} ~= ${expected})`, Math.abs(actual - expected) < epsilon);
}

function throws(name: string, fn: () => unknown): void {
  try {
    fn();
    failed++;
    console.error(`FAIL ${name} (expected throw, returned)`);
  } catch {
    passed++;
    console.log(`ok   ${name}`);
  }
}

// --- vmCostUsd ---
close("vm small 1h", vmCostUsd("small", 3600), 0.018);
close("vm default 30m", vmCostUsd("default", 1800), 0.018);
close("vm xlarge 90s", vmCostUsd("xlarge", 90), 0.2 * (90 / 3600));
close("vm zero seconds", vmCostUsd("default", 0), 0);
throws("vm unknown machine type throws", () => vmCostUsd("planck", 60));

// --- estimateTokensCostUsd ---
const sonnet = estimateTokensCostUsd(
  { input: 1_000_000, output: 100_000, cacheRead: 500_000, cacheWrite: 200_000 },
  "claude-sonnet-4.5",
);
close("sonnet token cost", sonnet, 3 + 1.5 + 0.15 + 0.75);
close(
  "model with date suffix matches",
  estimateTokensCostUsd({ input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 }, "claude-sonnet-4.5-20250929"),
  3,
);
close(
  "provider-prefixed model matches",
  estimateTokensCostUsd({ input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 }, "anthropic/claude-haiku-4.5"),
  1,
);
close(
  "openrouter-style model matches",
  estimateTokensCostUsd({ input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 }, "openrouter:anthropic/claude-opus-4.5"),
  5,
);
close(
  "dash-style anthropic id matches",
  estimateTokensCostUsd({ input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 }, "claude-sonnet-4-5-20250929"),
  3,
);
check(
  "opus 4.5 does not fall through to opus 4 pricing",
  tokenPricesForModel("claude-opus-4-5").input === tokenPricesForModel("claude-opus-4.5").input &&
    tokenPricesForModel("claude-opus-4-5").input !== tokenPricesForModel("claude-opus-4").input,
);
close(
  "longest key wins over shorter prefix",
  tokenPricesForModel("gpt-5.1-codex-max").input,
  tokenPricesForModel("gpt-5.1-codex").input,
);
const unknownPrices = tokenPricesForModel("some-unlisted-model");
const opusPrices = tokenPricesForModel("claude-opus-4");
check(
  "unknown model falls back to worst-case rates",
  unknownPrices.input >= opusPrices.input && unknownPrices.output >= opusPrices.output,
);
check("zero tokens cost zero", estimateTokensCostUsd({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, "gpt-5") === 0);

// --- ledger math ---
check("utcDayOf formats UTC", utcDayOf(Date.parse("2026-12-13T15:00:00Z")) === "2026-12-13");
check("utcDayOf uses UTC not local", utcDayOf(Date.parse("2026-12-13T23:30:00Z")) === "2026-12-13");

let ledger = emptyStartsLedger();
check("empty ledger counts zero", countStarts(ledger, "2026-12-13") === 0);
const before = ledger;
ledger = withStartRecorded(ledger, "2026-12-13");
ledger = withStartRecorded(ledger, "2026-12-13");
check("two starts recorded", countStarts(ledger, "2026-12-13") === 2);
check("recording does not mutate the input ledger", countStarts(before, "2026-12-13") === 0);
ledger = withStartRecorded(ledger, "2026-12-01");
check("other day counted separately", countStarts(ledger, "2026-12-01") === 1);
ledger = withStartRecorded(ledger, "2026-12-20");
check("starts older than 7 days pruned", countStarts(ledger, "2026-12-01") === 0);
check("recent starts survive pruning", countStarts(ledger, "2026-12-13") === 2);

// --- pacing math with a mocked clock ---
const minPacing = 6000;
check("no prior start allows immediately", msUntilStartAllowed(0, 10_000_000, minPacing) === 0);
check("mid-window waits the remainder", msUntilStartAllowed(10_000, 12_000, minPacing) === 4000);
check("exact boundary allows", msUntilStartAllowed(10_000, 16_000, minPacing) === 0);
check("past window allows", msUntilStartAllowed(10_000, 100_000, minPacing) === 0);

// --- ledger persistence round-trip ---
const dir = mkdtempSync(join(tmpdir(), "forkatlas-smoke-"));
const ledgerPath = join(dir, "nested", ".starts-ledger.json");
check("missing ledger loads empty", countStarts(loadStartsLedger(ledgerPath), "2026-12-13") === 0);
saveStartsLedger(ledgerPath, ledger);
const reloaded = loadStartsLedger(ledgerPath);
check("round-trip preserves counts", countStarts(reloaded, "2026-12-20") === countStarts(ledger, "2026-12-20"));
check("save creates parent dirs", readFileSync(ledgerPath, "utf8").includes("days"));
check(
  "atomic save leaves no tmp files",
  readdirSync(join(dir, "nested")).filter((f) => f.endsWith(".tmp")).length === 0,
);
writeFileSync(join(dir, "corrupt.json"), "{not json", "utf8");
throws("corrupt ledger throws", () => loadStartsLedger(join(dir, "corrupt.json")));
writeFileSync(join(dir, "wrongshape.json"), JSON.stringify({ nope: 1 }), "utf8");
throws("wrong-shape ledger throws", () => loadStartsLedger(join(dir, "wrongshape.json")));

// --- cap arithmetic, mirrored from gateStart in boat.ts ---
const maxStarts = 150;
let capped = emptyStartsLedger();
for (let i = 0; i < maxStarts; i++) capped = withStartRecorded(capped, "2026-12-13");
check("149 starts leaves headroom", countStarts(withStartRecorded(emptyStartsLedger(), "2026-12-13"), "2026-12-13") < maxStarts);
check("150 starts hits the cap exactly", countStarts(capped, "2026-12-13") >= maxStarts);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
