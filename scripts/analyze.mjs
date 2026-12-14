// Reads all completed run manifests, outputs experiment summary table.
// Usage: node scripts/analyze.mjs
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const runsDir = "data/runs";
const rows = [];
for (const entry of readdirSync(runsDir).sort()) {
  const mp = join(runsDir, entry, "manifest.json");
  if (!existsSync(mp)) continue;
  const m = JSON.parse(readFileSync(mp, "utf8"));
  if (!m.completedAt) continue;
  const passes = m.branches.filter((b) => b.verdict === "pass").length;
  const fails = m.branches.filter((b) => b.verdict === "fail").length;
  const invalid = m.branches.filter((b) => (b.verdict ?? "").startsWith("invalid")).length;
  rows.push({
    run: m.runId.slice(-8),
    task: m.task,
    arm: m.arm,
    factor: m.branchFactor,
    pass: passes,
    fail: fails,
    other: m.branches.length - passes - fails,
    invalid,
    correlated: (() => {
      const undetermined = m.branches.filter((b) => b.verdict === "harness_error" || b.verdict == null).length;
      if (invalid > 0) return `${invalid}-INVALID`;
      if (undetermined > 0) return `UNVERIFIED(${undetermined})`;
      if (passes === 0 && fails === m.branches.length && m.branches.length > 1) return "ALL-FAIL-correlated";
      if (passes === m.branches.length && m.branches.length > 1) return "ALL-PASS";
      if (passes === m.branches.length) return "PASS-solo";
      if (fails === m.branches.length) return "FAIL-solo";
      return "DIVERGENT";
    })(),
  });
}
console.log("run      | task          | arm           | N | pass | fail | outcome");
console.log("-".repeat(78));
for (const r of rows) {
  console.log(`${r.run} | ${r.task.padEnd(13)} | ${(r.arm ?? "").padEnd(13)} | ${r.factor} | ${r.pass}    | ${r.fail}    | ${r.correlated}`);
}
console.log(`\ntotal runs: ${rows.length}`);
