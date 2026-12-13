// Generates data/runs/index.json so the replay UI can load real runs.
// Usage: node scripts/export-ui-index.mjs [dataDir]
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const dataDir = process.argv[2] ?? "data";
const runsDir = join(dataDir, "runs");
const runs = [];
for (const entry of readdirSync(runsDir)) {
  const manifestPath = join(runsDir, entry, "manifest.json");
  if (!existsSync(manifestPath)) continue;
  try {
    const m = JSON.parse(readFileSync(manifestPath, "utf8"));
    if (!m.runId || !m.completedAt) continue; // skip incomplete runs
    runs.push({
      runId: m.runId,
      task: m.task,
      arm: m.arm,
      branchFactor: m.branchFactor,
      rep: m.rep,
      startedAt: m.startedAt,
      path: entry,
    });
  } catch { /* skip unreadable */ }
}
runs.sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
writeFileSync(join(runsDir, "index.json"), JSON.stringify({ sample: false, runs }, null, 2));
console.log(`index.json written: ${runs.length} completed run(s)`);
