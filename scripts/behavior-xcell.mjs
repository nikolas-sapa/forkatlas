// Cross-cell behavioral convergence: command-bigram overlap across all unguided branches.
import { readFileSync, existsSync } from "node:fs";

function profile(hf) {
  const h = JSON.parse(readFileSync(hf, "utf8"));
  let entries = Array.isArray(h) ? h : (h.entries ?? h);
  if (!Array.isArray(entries) && entries && Array.isArray(entries.entries)) entries = entries.entries;
  if (!Array.isArray(entries)) entries = [];
  return entries
    .map((e) => (e.command ?? "").split(/\s+/).slice(0, 2).join(" ").replace(/["']/g, ""))
    .filter(Boolean);
}
function shingles(seq, n = 2) {
  const s = new Set();
  for (let i = 0; i <= seq.length - n; i++) s.add(seq.slice(i, i + n).join(" | "));
  return s;
}
function jac(a, b) {
  let i = 0;
  for (const x of a) if (b.has(x)) i++;
  return i / (a.size + b.size - i);
}
const runs = [
  ["r1b1", "data/runs/fk-devin-mxn10v7j/events/branch-1.history.json"],
  ["r1b2", "data/runs/fk-devin-mxn10v7j/events/branch-2.history.json"],
  ["r2b1", "data/runs/fk-devin-mxn6234t/events/branch-1.history.json"],
  ["r2b2", "data/runs/fk-devin-mxn6234t/events/branch-2.history.json"],
];
const profs = new Map(runs.map(([k, f]) => [k, existsSync(f) ? shingles(profile(f)) : null]));
const keys = [...profs.keys()];
for (let i = 0; i < keys.length; i++)
  for (let j = i + 1; j < keys.length; j++) {
    const a = profs.get(keys[i]);
    const b = profs.get(keys[j]);
    if (a && b) console.log(`${keys[i]} vs ${keys[j]}: command-bigram jaccard ${jac(a, b).toFixed(2)}`);
  }
