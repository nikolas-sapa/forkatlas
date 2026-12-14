// Backfills command history for existing devin cells (free reads, no starts).
import * as boat from "../dist/boat.js";
import { writeFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

for (const run of process.argv.slice(2)) {
  const statePath = join("data/runs", run, "driver-state.json");
  if (!existsSync(statePath)) continue;
  const s = JSON.parse(readFileSync(statePath, "utf8"));
  mkdirSync(join("data/runs", run, "events"), { recursive: true });
  for (const br of s.branches ?? []) {
    try {
      const hist = await boat.getCommandHistory(br.sandboxId);
      writeFileSync(join("data/runs", run, "events", `branch-${br.branchIndex}.history.json`), JSON.stringify(hist, null, 2));
      console.log(run, "branch", br.branchIndex, "->", hist.length, "commands");
    } catch (e) {
      console.log(run, "branch", br.branchIndex, "err:", String(e?.message ?? e).slice(0, 80));
    }
  }
}
