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
}
