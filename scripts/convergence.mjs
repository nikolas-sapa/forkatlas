// Patch-convergence analysis: how similar are the fixes parallel branches produce?
// Metrics per branch pair: file overlap (Jaccard), added-line similarity (token Jaccard),
// size ratio. Usage: node scripts/convergence.mjs <runDir> [runDir2...]
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

function parsePatch(text) {
  const files = new Set();
  const addedTokens = new Set();
  const addedLines = [];
  for (const line of text.split("\n")) {
    if (line.startsWith("+++ b/")) files.add(line.slice(6));
    else if (line.startsWith("diff --git")) {
      const m = line.match(/b\/(\S+)$/);
      if (m) files.add(m[1]);
    } else if (line.startsWith("+") && !line.startsWith("+++")) {
      const body = line.slice(1).trim();
      if (body.length > 0) {
        addedLines.push(body);
        for (const tok of body.split(/[^a-zA-Z0-9_]+/).filter((t) => t.length > 2)) addedTokens.add(tok);
      }
    }
  }
  return { files, addedTokens, addedLines };
}

function jaccard(a, b) {
  if (a.size + b.size === 0) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}


// ---------- mechanism-convergence layer (MSJ) — pre-registered taxonomies per docs/convergence-methodology.md ----------
const TAXONOMIES = {
  "cache-race": {
    "write-serialization": /mutex|lock|semaphore|serializ|acquire|\.queue\(|queueMicrotask|chain|promiseQueue/i,
    "per-key-serialization": /perKey|per-key|keyed|locks\.get|queues\.get|mutexFor|queueFor|byId\s*\(/i,
    "global-serialization": /writeQueue|globalQueue|storeQueue|let\s+queue\b|const\s+queue\s*=\s*Promise/i,
    "version-guard": /writeVersions|versionOf|canUseSnapshot|highWater|version\s*[<>=!]=?|\bversion\s*<\s*|if\s*\(version/i,
    "atomic-persistence": /\.tmp|tmpFile|temp.*rename|rename\s*\(|renameSync|atomic/i,
    "cache-invalidation": /invalidate|entries\.delete|cache\.delete|delete\s+cached/i,
    "cache-write-through": /writeThrough|write-through|cache\.set\s*\(/i,
    "store-read-repair": /readRepair|read-repair|repairStale|reconcile.*cache/i,
    "cache-bypass": /bypass.*cache|cache.*bypass|disableCache|CACHE_OFF/i,
    "error-tolerant-json": /catch\s*[({][^)}]*json|JSON\.parse[\s\S]{0,80}catch|malformed|torn/i,
  },
  "dirty-migrate": {
    "schema-version-reconcile": /schemaVersion|migration.*version|version.*migrat|user_version/i,
    "canonical-seed-rebuild": /seed|canonical|rebuild.*rows|reseed/i,
    "migration-fix-forward": /migration|migrate\s*\(|ALTER\s+TABLE|fix-forward/i,
    "join-or-null-repair": /LEFT\s+JOIN|COALESCE|IFNULL|join/i,
    "checksum-restore": /checksum|sha256|hash.*restore|verifyBytes/i,
    "orphan-quarantine": /quarantine|orphan/i,
    "idempotent-startup-repair": /startup|boot|ensureRepaired|if\s*\(!.*repaired/i,
    "destructive-reset": /DROP\s+TABLE|DELETE\s+FROM|unlink|rm\b|reset/i,
  },
};

export function detectMechanisms(patchText, task) {
  const tax = TAXONOMIES[task] ?? TAXONOMIES["cache-race"];
  const found = new Set();
  for (const [mech, re] of Object.entries(tax)) {
    if (re.test(patchText)) found.add(mech);
  }
  return found;
}

export function mechanismReport(runDir, task) {
  const p1 = join(runDir, "patches", "branch-1.patch");
  const p2 = join(runDir, "patches", "branch-2.patch");
  if (!existsSync(p1) || !existsSync(p2)) return null;
  const m1 = detectMechanisms(readFileSync(p1, "utf8"), task);
  const m2 = detectMechanisms(readFileSync(p2, "utf8"), task);
  const msj = jaccard(m1, m2);
  return { m1: [...m1], m2: [...m2], msj };
}

const collected = [];
for (const runDir of process.argv.slice(2)) {
  const p1 = join(runDir, "patches", "branch-1.patch");
  const p2 = join(runDir, "patches", "branch-2.patch");
  if (!existsSync(p1) || !existsSync(p2)) {
    console.log(`${runDir}: patches missing (pre-persistence run — recovery queued)`);
    continue;
  }
  const a = parsePatch(readFileSync(p1, "utf8"));
  const b = parsePatch(readFileSync(p2, "utf8"));
  console.log(`${runDir}:`);
  console.log(`  files changed:  b1=[${[...a.files]}] b2=[${[...b.files]}]  file-jaccard=${jaccard(a.files, b.files).toFixed(2)}`);
  console.log(`  added-token jaccard=${jaccard(a.addedTokens, b.addedTokens).toFixed(2)}  |  sizes: ${a.addedLines.length} vs ${b.addedLines.length} added lines`);
  const la = new Set(a.addedLines.filter((l) => l.length > 3));
  const lb = new Set(b.addedLines.filter((l) => l.length > 3));
  console.log(`  added-line jaccard=${jaccard(la, lb).toFixed(2)}  |  reading: file-level = approach convergence, line-level = implementation divergence`);
  const taskGuess = runDir.includes("mxn") || existsSync(join(runDir, "driver-state.json")) ? "cache-race" : "cache-race";
  const mr = mechanismReport(runDir, taskGuess);
  if (mr) console.log(`  MSJ mechanism-jaccard=${mr.msj.toFixed(2)}  b1=[${mr.m1.join(",")}]  b2=[${mr.m2.join(",")}]`);
  const runId = runDir.split("/").pop();
  collected.push({
    runId,
    fileJaccard: jaccard(a.files, b.files),
    tokenJaccard: jaccard(a.addedTokens, b.addedTokens),
    lineJaccard: jaccard(la, lb),
    msj: mr ? mr.msj : null,
    mechanisms1: mr ? mr.m1 : [],
    mechanisms2: mr ? mr.m2 : [],
  });
}

// emit machine-readable convergence data for the UI
if (collected.length) {
  const { writeFileSync } = await import("node:fs");
  writeFileSync("data/runs/convergence.json", JSON.stringify({ generated: new Date().toISOString(), pairs: collected }, null, 2));
  console.log("convergence.json written:", collected.length, "pairs");
}
