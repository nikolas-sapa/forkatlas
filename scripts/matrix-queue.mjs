// Matrix execution queue — machine-readable priority list + budget math.
// Usage: node scripts/matrix-queue.mjs status
// Reads data/.starts-ledger.json (rolling 24h window, cap 75) and prints
// what can run now, what is blocked, and when the next slot frees.
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const CAP = 75;
const WINDOW_MS = 24 * 3600 * 1000;
const LEDGER = "data/.starts-ledger.json";
const QUEUE_FILE = "data/matrix-queue.json";

// Canonical queue — priority ordered. cost = estimated sandbox starts.
// status: pending | done | blocked | invalid
const DEFAULT_QUEUE = [
  { id: "verify-unguided-cr", kind: "verify", run: "fk-devin-mxn10v7j", cost: 3, status: "pending", note: "patches captured, snapshots preserved — pure verification" },
  { id: "patch-recovery", kind: "recover", cost: 6, status: "pending", note: "resume each old branch once, capture diff text: mw28i2 x2, my920q x2, n0409w x2" },
  { id: "cr-unguided-r2", kind: "cell", fixture: "cache-race", arm: "unguided", factor: 2, rep: 2, cost: 7, status: "pending" },
  { id: "dm-unguided-r1", kind: "cell", fixture: "dirty-migrate", arm: "unguided", factor: 2, rep: 1, cost: 7, status: "pending" },
  { id: "cr-diverse-r2", kind: "cell", fixture: "cache-race", arm: "diverse", factor: 2, rep: 2, cost: 7, status: "pending" },
  { id: "dm-diverse-r3", kind: "cell", fixture: "dirty-migrate", arm: "diverse", factor: 2, rep: 3, cost: 7, status: "pending", note: "replaces invalidated r1 measurement" },
  { id: "cr-factor1-r1", kind: "cell", fixture: "cache-race", arm: "solo", factor: 1, rep: 1, cost: 4, status: "pending", note: "single-branch control" },
  { id: "dm-factor1-r1", kind: "cell", fixture: "dirty-migrate", arm: "solo", factor: 1, rep: 1, cost: 4, status: "pending", note: "single-branch control" },
];

function loadLedger() {
  if (!existsSync(LEDGER)) return { starts: [] };
  try { return JSON.parse(readFileSync(LEDGER, "utf8")); } catch { return { starts: [] }; }
}

function loadQueue() {
  if (!existsSync(QUEUE_FILE)) {
    writeFileSync(QUEUE_FILE, JSON.stringify(DEFAULT_QUEUE, null, 2));
    return DEFAULT_QUEUE;
  }
  return JSON.parse(readFileSync(QUEUE_FILE, "utf8"));
}

async function budget() {
  // ground truth: boat limits API (rolling windows, server-side)
  try {
    const boat = await import("../dist/boat.js");
    const lim = await boat.getLimits();
    return {
      used: lim.starts.day.used, remaining: lim.starts.day.remaining,
      hour: lim.starts.hour, minute: lim.starts.minute,
      computeLeftH: ((lim.trialComputeCapSeconds - lim.trialComputeUsedSeconds) / 3600).toFixed(1),
      trialEnds: lim.subscriptionTrialEndsAt,
      nextFree: null,
    };
  } catch (e) {
    return { used: "?", remaining: 0, nextFree: null, err: String(e?.message ?? e).slice(0, 80) };
  }
}

const cmd = process.argv[2] ?? "status";

if (cmd === "status") {
  const b = await budget();
  const q = loadQueue();
  console.log(`starts today: ${b.used}/${CAP} used, ${b.remaining} remaining | hour: ${b.hour?.used}/${b.hour?.limit} | compute left: ${b.computeLeftH}h | TRIAL ENDS: ${b.trialEnds}`);
  if (b.err) console.log("limits api err:", b.err);
  let spendable = Math.max(0, b.remaining);
  console.log("\nqueue (priority order):");
  for (const item of q) {
    if (item.status === "done") { console.log(`  [done]    ${item.id}`); continue; }
    const fits = spendable >= item.cost;
    const tag = item.status !== "pending" ? item.status : fits ? "runnable" : "blocked ";
    if (fits && item.status === "pending") spendable -= item.cost;
    console.log(`  [${tag}] ${item.id} (cost ~${item.cost}) ${item.note ?? ""}`);
  }
} else if (cmd === "mark") {
  const [, , , id, status] = process.argv;
  const q = loadQueue();
  const item = q.find((i) => i.id === id);
  if (!item) { console.error("unknown id:", id); process.exit(1); }
  item.status = status;
  writeFileSync(QUEUE_FILE, JSON.stringify(q, null, 2));
  console.log(`${id} -> ${status}`);
} else if (cmd === "record-start") {
  // called by the driver whenever a sandbox starts — keeps the ledger honest
  const ledger = loadLedger();
  ledger.starts = [...(ledger.starts ?? []), new Date().toISOString()];
  writeFileSync(LEDGER, JSON.stringify(ledger, null, 2));
  const b = budget();
  console.log(`recorded. window usage: ${b.used}/${CAP}`);
}
