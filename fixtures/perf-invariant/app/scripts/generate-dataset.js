'use strict';

const fs = require('node:fs');
const path = require('node:path');

function lcg(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function makePrototypes() {
  const random = lcg(4194301);
  const prototypes = [];
  for (let group = 0; group < 4; group += 1) {
    for (let type = 0; type < 140; type += 1) {
      const vector = [];
      for (let index = 0; index < 12; index += 1) {
        vector.push(5 + Math.floor(random() * 58));
      }
      prototypes.push({
        group,
        mask: 1 + Math.floor(random() * 127),
        vector
      });
    }
  }
  return prototypes;
}

function generate(count, seed) {
  const prototypes = makePrototypes();
  const random = lcg(seed);
  const rows = [];
  for (let index = 0; index < count; index += 1) {
    const group = Math.floor(random() * 4);
    const typeIndex = group * 140 + Math.floor(random() * 140);
    const prototype = prototypes[typeIndex];
    rows.push({
      id: `r${String(index).padStart(6, '0')}`,
      group,
      mask: prototype.mask,
      vector: prototype.vector
    });
  }
  return rows;
}

const outputPath = path.resolve(process.argv[2] || path.join(__dirname, '..', '.data', 'records.jsonl'));
const count = Number(process.argv[3] || 18000);
const seed = Number(process.argv[4] || 8675309);
const rows = generate(count, seed);
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, rows.map((row) => JSON.stringify(row)).join('\n') + '\n', 'utf8');
console.log(`generated ${count} records seed ${seed}`);
