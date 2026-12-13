import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateRunManifest } from "../js/schema.js";

const uiRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const jsDir = join(uiRoot, "js");
const jsFiles = readdirSync(jsDir).filter((name) => name.endsWith(".js")).sort();
const failures = [];

for (const name of jsFiles) {
  const path = join(jsDir, name);
  const result = spawnSync(process.execPath, ["--check", path], { encoding: "utf8" });
  if (result.status !== 0) failures.push(`syntax ${name}: ${result.stderr.trim()}`);
}

const sampleIndexPath = join(uiRoot, "sample-data", "index.json");
const sampleIndex = JSON.parse(readFileSync(sampleIndexPath, "utf8"));
assert.equal(sampleIndex.sample, true, "sample index must carry sample:true");

const verdicts = new Set();
const factors = new Set();
let manifestCount = 0;
let branchCount = 0;

for (const entry of sampleIndex.runs) {
  assert.equal(entry.sample, true, `${entry.runId} index entry must carry sample:true`);
  const runDir = join(uiRoot, "sample-data", entry.path);
  const manifest = JSON.parse(readFileSync(join(runDir, "manifest.json"), "utf8"));
  manifestCount += 1;
  factors.add(manifest.branchFactor);
  const errors = validateRunManifest(manifest);
  if (errors.length) failures.push(`${entry.runId}: ${errors.join("; ")}`);

  for (const embedded of manifest.branches) {
    branchCount += 1;
    verdicts.add(embedded.verdict);
    const fileBranch = JSON.parse(readFileSync(join(runDir, "branches", `${embedded.branchIndex}.json`), "utf8"));
    assert.deepEqual(fileBranch, embedded, `${entry.runId} branch ${embedded.branchIndex} file must match embedded manifest record`);
    assert.equal(embedded.sample, true, `${entry.runId} B${embedded.branchIndex} must carry sample:true`);
  }
}

for (const requiredVerdict of ["pass", "fail", "timeout", "rejected_test_tampering", "invalid_fork"]) {
  if (!verdicts.has(requiredVerdict)) failures.push(`sample data does not exercise verdict ${requiredVerdict}`);
}
for (const factor of [1, 2, 4]) {
  if (!factors.has(factor)) failures.push(`sample data does not exercise branch factor ${factor}`);
}

const staticFiles = [
  join(uiRoot, "index.html"),
  join(uiRoot, "styles.css"),
  ...jsFiles.map((name) => join(jsDir, name)),
];
for (const path of staticFiles) {
  const text = readFileSync(path, "utf8")
    .replaceAll("http://www.w3.org/2000/svg", "")
    .replaceAll("http://localhost:8000/ui/", "");
  if (/https?:\/\//i.test(text)) failures.push(`external network URL found in ${path}`);
}
if (!readFileSync(join(uiRoot, "styles.css"), "utf8").includes("#006bff")) {
  failures.push("accent color #006bff missing from styles.css");
}

if (failures.length) {
  console.error("forkatlas UI smoke failed");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(`forkatlas UI smoke ok: ${jsFiles.length} modules, ${manifestCount} sample manifests, ${branchCount} branches`);
console.log(`coverage: verdicts=${[...verdicts].sort().join(",")}; factors=${[...factors].sort((a, b) => a - b).join(",")}`);
