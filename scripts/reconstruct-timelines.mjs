// Reconstructs real per-branch timelines from Boat command history.
// Devin-driver runs recorded synthetic/compressed timestamps in manifests;
// the command histories (events/branch-N.history.json) carry real wall-clock
// startedAt/finishedAt per command. Zero-cost data recovery.
// Writes: events/branch-N.events.ndjson + patches branches/N.json timestamps.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

function classify(cmd) {
  const c = String(cmd);
  if (c === "(process 0)") return "spawn";
  if (c.includes("git diff")) return "operator-capture";
  if (c.includes("git add")) return "operator-capture";
  if (c.includes("check.sh")) return "check";
  if (c.includes("base64") || c.includes("printf %s")) return "write";
  if (/cat |sed|head|tail|find |ls /.test(c)) return "explore";
  if (c.includes("node -e") || c.includes("node --")) return "probe";
  if (c.includes("npm")) return "npm";
  if (c.includes("sqlite") || c.includes(".db")) return "db";
  if (c.includes("curl")) return "network";
  return "other";
}

let updated = 0;
for (const run of process.argv.slice(2)) {
  const dir = join("data/runs", run);
  const statePath = join(dir, "driver-state.json");
  if (!existsSync(statePath)) { console.log(run, "no driver state"); continue; }
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  const t0 = new Date(state.startedAt).getTime();
  if (!Number.isFinite(t0)) { console.log(run, "no start time"); continue; }

  for (const br of state.branches ?? []) {
    const histPath = join(dir, "events", `branch-${br.branchIndex}.history.json`);
    if (!existsSync(histPath)) continue;
    const hist = JSON.parse(readFileSync(histPath, "utf8"));
    const sorted = [...hist]
      .filter((c) => c.startedAt)
      .sort((a, b) => new Date(a.startedAt) - new Date(b.startedAt));
    if (!sorted.length) continue;

    const first = new Date(sorted[0].startedAt).getTime();
    const agentCmds = sorted.filter((c) => {
      const k = classify(c.command);
      return k !== "spawn" && k !== "operator-capture";
    });
    const captureCmds = sorted.filter((c) => classify(c.command) === "operator-capture");
    const firstAgent = agentCmds.length ? new Date(agentCmds[0].startedAt).getTime() : first;
    const lastAgent = agentCmds.length ? new Date(agentCmds[agentCmds.length - 1].startedAt).getTime() : first;
    const verifyStart = captureCmds.length ? new Date(captureCmds[0].startedAt).getTime() : lastAgent;
    const lastCmd = new Date(sorted[sorted.length - 1].startedAt).getTime();

    // events ndjson — every command becomes a replayable event
    const events = sorted.map((c) => {
      const startMs = new Date(c.startedAt).getTime() - t0;
      const endMs = c.finishedAt ? new Date(c.finishedAt).getTime() - t0 : startMs;
      return JSON.stringify({
        tMs: startMs,
        endMs,
        kind: classify(c.command),
        exitCode: c.exitCode ?? null,
        label: String(c.command).slice(0, 140),
      });
    }).join("\n") + "\n";
    const eventsRel = `events/branch-${br.branchIndex}.events.ndjson`;
    writeFileSync(join(dir, eventsRel), events);
    mkdirSync(join(dir, "branches", "events"), { recursive: true });
    writeFileSync(join(dir, "branches", "events", `branch-${br.branchIndex}.events.ndjson`), events);

    // patch the branch record with real timestamps
    const branchPath = join(dir, "branches", `${br.branchIndex}.json`);
    if (existsSync(branchPath)) {
      const rec = JSON.parse(readFileSync(branchPath, "utf8"));
      rec.timestamps = {
        ...(rec.timestamps ?? {}),
        forkReadyMs: first - t0,
        promptStartMs: firstAgent - t0,
        promptEndMs: lastAgent - t0,
        verifyStartMs: verifyStart - t0,
        verifyEndMs: lastCmd - t0,
      };
      rec.eventsPath = eventsRel;
      rec.timelineReconstructed = true;
      writeFileSync(branchPath, JSON.stringify(rec, null, 2));
      updated++;
      console.log(run, "branch", br.branchIndex, "->", sorted.length, "events, span", ((lastCmd - first) / 60000).toFixed(1), "min");
    }
  }
}
console.log("branch records updated:", updated);
