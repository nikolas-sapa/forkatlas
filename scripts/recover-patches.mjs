// Patch recovery: resume each branch sandbox of older devin cells, capture
// the diff text (older manifests only have stats), stop again.
// Costs ~1 start per branch. Run when starts budget allows.
// Usage: node scripts/recover-patches.mjs <runId> [runId...]
import * as boat from "../dist/boat.js";
import { capturePatch } from "../dist/orchestrator.js";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";

for (const run of process.argv.slice(2)) {
  const statePath = join("data/runs", run, "driver-state.json");
  if (!existsSync(statePath)) { console.log(run, "no state"); continue; }
  const s = JSON.parse(readFileSync(statePath, "utf8"));
  const baseGitSha = s.checkpoint?.gitSha;
  if (!baseGitSha) { console.log(run, "no checkpoint sha"); continue; }
  mkdirSync(join("data/runs", run, "patches"), { recursive: true });
  for (const br of s.branches ?? []) {
    const outPath = join("data/runs", run, "patches", `branch-${br.branchIndex}.patch`);
    if (existsSync(outPath)) { console.log(run, "branch", br.branchIndex, "already have patch"); continue; }
    try {
      const state = await boat.getStatus(br.sandboxId).catch(() => "unknown");
      if (state !== "running" && state !== "ready" && state !== "idle") {
        console.log(run, "branch", br.branchIndex, "resuming from", state);
        execSync(`boat resume ${br.sandboxId}`, { stdio: "pipe" });
        for (let i = 0; i < 30; i++) {
          await new Promise((r) => setTimeout(r, 4000));
          const st = await boat.getStatus(br.sandboxId).catch(() => "unknown");
          if (st === "running" || st === "ready" || st === "idle") break;
        }
      }
      const patch = await capturePatch({ boat, sandboxId: br.sandboxId, baseGitSha });
      writeFileSync(outPath, patch.patchText ?? "");
      console.log(run, "branch", br.branchIndex, "patch captured:", (patch.patchText ?? "").length, "chars");
    } catch (e) {
      console.log(run, "branch", br.branchIndex, "err:", String(e?.message ?? e).slice(0, 100));
    } finally {
      try { await boat.stop(br.sandboxId); } catch { /* best effort */ }
    }
  }
}
console.log("done");
