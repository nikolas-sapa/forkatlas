// Zero-credential experiment driver. Mechanics only — intelligence happens
// in-session between phases (prime diagnosis by operator, branch fixes by
// independent subagents). Usage:
//   node scripts/devin-run.mjs prepare --task cache-race
//   node scripts/devin-run.mjs fork --run <runDir> [--factor 2]
//   node scripts/devin-run.mjs verify --run <runDir>
import { writeFileSync, readFileSync, existsSync, mkdirSync } from "node:fs";
import { mkdirSync as mk } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import * as boat from "../dist/boat.js";
import { prepareFixtureSandbox, captureRemoteState, capturePatch, checkpoint, SandboxSafetyController } from "../dist/orchestrator.js";
import { verifyBranch } from "../dist/verify.js";

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
const statePath = (runDir) => join(runDir, "driver-state.json");
const loadState = (runDir) => JSON.parse(readFileSync(statePath(runDir), "utf8"));
const saveState = (runDir, s) => writeFileSync(statePath(runDir), JSON.stringify(s, null, 2));

if (cmd === "prepare") {
  const task = opt("task");
  if (!task) throw new Error("prepare needs --task");
  const runId = `fk-devin-${Date.now().toString(36)}`;
  const runDir = join("data", "runs", runId);
  mkdirSync(runDir, { recursive: true });
  const control = new SandboxSafetyController({ boat, dataDir: "data", runId });
  const prepared = await prepareFixtureSandbox(`fixtures/${task}`, { run: runId, driver: "devin" }, { boat, sandboxControl: control, machineType: "small", ttlSeconds: 1800, installSignalHandlers: false });
  const arm = opt("arm", "diverse");
  saveState(runDir, { runId, task, arm, phase: "primed", sourceSandboxId: prepared.sandbox.id, initialGitSha: prepared.initialGitSha, baselineCheckExit: prepared.baselineCheck.exitCode, startedAt: new Date().toISOString() });
  console.log(JSON.stringify({ runId, runDir, sandboxId: prepared.sandbox.id, baselineCheckExit: prepared.baselineCheck.exitCode, next: "operator diagnoses via boat exec, then: fork --run " + runDir }));
} else if (cmd === "fork") {
  const runDir = opt("run");
  const factor = parseInt(opt("factor", "2"), 10);
  const s = loadState(runDir);
  const control = new SandboxSafetyController({ boat, dataDir: "data", runId: s.runId });
  let cp = s.checkpoint;
  if (!cp) {
    cp = await checkpoint({ boat, sandboxControl: control, sandboxId: s.sourceSandboxId });
    if (cp.checkExitCode === 0) throw new Error("prime leakage: check passes at checkpoint, run invalid");
    s.checkpoint = cp;
    saveState(runDir, s);
  }
  await control.stop(s.sourceSandboxId).catch(() => undefined);
  const branches = [];
  for (let i = 1; i <= factor; i++) {
    let fork;
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        fork = await control.fork({ sourceSandboxId: s.sourceSandboxId, idempotencyKey: `${s.runId}-${i}-${attempt}`, ttlSeconds: 1800, labels: { run: s.runId, role: "branch", branch: String(i) } });
        break;
      } catch (error) {
        if (attempt === 4) throw error;
        await new Promise((r) => setTimeout(r, 12_000)); // snapshot finalization race after checkpoint stop
      }
    }
    await control.waitReady(fork.id, 120_000);
    const st = await captureRemoteState({ boat, sandboxId: fork.id });
    branches.push({ branchIndex: i, sandboxId: fork.id, hashMatch: st.treeHash === cp.treeHash, gitSha: st.gitSha, readyAtMs: Date.now() });
  }
  Object.assign(s, { phase: "branched", checkpoint: cp, branches });
  saveState(runDir, s);
  console.log(JSON.stringify({ branches, checkpointTreeHash: cp.treeHash.slice(0, 12), next: "subagents implement per-branch strategies, then: verify --run " + runDir }));
} else if (cmd === "verify") {
  const runDir = opt("run");
  const s = loadState(runDir);
  const control = new SandboxSafetyController({ boat, dataDir: "data", runId: s.runId });
  const results = [];
  const prior = new Map((s.results ?? []).filter((r) => r.verdict === "pass" || r.verdict === "fail").map((r) => [r.branchIndex, r]));
  for (const br of s.branches) {
    if (prior.has(br.branchIndex)) {
      console.log(`branch ${br.branchIndex}: reusing prior verdict ${prior.get(br.branchIndex).verdict} (skipping re-verification)`);
      results.push(prior.get(br.branchIndex));
      continue;
    }
    try { execSync(`boat resume ${br.sandboxId}`, { stdio: "pipe" }); } catch { /* already running is fine */ }
    await control.waitReady(br.sandboxId, 120_000).catch(() => undefined);
    try {
      const history = await boat.getCommandHistory(br.sandboxId);
      mk(join(runDir, "events"), { recursive: true });
      writeFileSync(join(runDir, "events", `branch-${br.branchIndex}.history.json`), JSON.stringify(history, null, 2));
    } catch { /* history is best-effort replay data */ }
    const patch = await capturePatch({ boat, sandboxId: br.sandboxId, baseGitSha: s.checkpoint.gitSha });
    mk(join(runDir, "patches"), { recursive: true });
    writeFileSync(join(runDir, "patches", `branch-${br.branchIndex}.patch`), patch.patchText ?? "");
    const fin = await captureRemoteState({ boat, sandboxId: br.sandboxId }).catch(() => undefined);
    await control.stop(br.sandboxId).catch(() => undefined);
    const v = await verifyBranch({ boat, sandboxControl: control, fixtureDir: `fixtures/${s.task}`, sourceSandboxId: s.sourceSandboxId, patchText: patch.patchText ?? "", runId: s.runId, branchIndex: br.branchIndex, machineType: "small", ttlSeconds: 900, labels: { run: s.runId } });
    results.push({ branchIndex: br.branchIndex, verdict: v.verdict, detail: v.detail, patchStat: { files: patch.files, insertions: patch.insertions, deletions: patch.deletions }, finalTreeHash: fin?.treeHash, hashMatch: br.hashMatch, verifyEndMs: Date.now(), branchWorkMs: Date.now() - (br.readyAtMs ?? Date.now()) - (v.verifyEndMs - v.verifyStartMs) });
  }
  Object.assign(s, { phase: "verified", results, completedAt: new Date().toISOString() });
  saveState(runDir, s);
  const arm = s.arm ?? "diverse";
  const factor = s.branches.length;
  const diverseStrategies = ["minimal-patch", "root-cause", "test-first", "unguided"];
  let fkSha = "unknown";
  try { fkSha = execSync("git rev-parse HEAD", { encoding: "utf8" }).trim(); } catch {}
  const branchesOut = results.map((r) => {
    const patchText = existsSync(join(runDir, "patches", `branch-${r.branchIndex}.patch`)) ? readFileSync(join(runDir, "patches", `branch-${r.branchIndex}.patch`), "utf8") : "";
    return {
      runId: s.runId, task: s.task, arm, branchFactor: factor, rep: 1,
      branchIndex: r.branchIndex,
      strategy: arm === "unguided" ? "unguided" : diverseStrategies[(r.branchIndex - 1) % diverseStrategies.length],
      machineType: "small",
      verdict: r.verdict,
      verifyDetail: r.detail,
      patchStat: { files: r.patchStat?.files ?? 0, insertions: r.patchStat?.insertions ?? 0, deletions: r.patchStat?.deletions ?? 0, patchText },
      finalTreeHash: r.finalTreeHash,
      initialHashMatch: r.hashMatch,
      timestamps: { verifyEndMs: r.verifyEndMs, branchWorkMs: r.branchWorkMs },
    };
  });
  writeFileSync(join(runDir, "manifest.json"), JSON.stringify({ runId: s.runId, task: s.task, arm, branchFactor: factor, rep: 1, startedAt: s.startedAt, completedAt: s.completedAt, harness: "devin-subagent", forkatlasGitSha: fkSha, fixtureVersion: s.checkpoint?.treeHash ?? "unknown", branches: branchesOut }, null, 2));
  await control.emergencyStopAll().catch(() => undefined);
  console.log(JSON.stringify({ results: results.map((r) => ({ branch: r.branchIndex, verdict: r.verdict })), manifest: join(runDir, "manifest.json") }));
} else {
  console.error("usage: prepare|fork|verify");
  process.exit(1);
}
