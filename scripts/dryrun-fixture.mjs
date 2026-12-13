// Live dry-run: create one sandbox, prepare fixture, confirm baseline fails, capture state, tear down.
// Usage: node scripts/dryrun-fixture.mjs fixtures/cache-race
import { prepareFixtureSandbox, captureRemoteState } from "../dist/orchestrator.js";
import * as boat from "../dist/boat.js";

const fixture = process.argv[2] ?? "fixtures/cache-race";
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);

log(`preparing ${fixture} on live Boat sandbox`);
const prepared = await prepareFixtureSandbox(fixture, { run: "dryrun", dryrun: "true" }, { machineType: "small", ttlSeconds: 900 });
log(`sandbox ${prepared.sandbox.id} ready; baseline check exit=${prepared.baselineCheck.exitCode} (expected nonzero)`);
console.log("baseline stdout tail:", prepared.baselineCheck.stdout.slice(-300));
console.log("baseline stderr tail:", prepared.baselineCheck.stderr.slice(-300));

let state;
try {
state = await captureRemoteState({ boat, sandboxId: prepared.sandbox.id });
log(`remote state: gitSha=${state.gitSha?.slice(0, 8)} treeHash=${state.treeHash?.slice(0, 12)} services=${JSON.stringify(state.serviceManifestHash?.slice(0, 12))}`);

} finally {
await prepared.sandboxControl.emergencyStopAll();
}
log("teardown complete, zero leaked sandboxes expected");
process.exit(0);
