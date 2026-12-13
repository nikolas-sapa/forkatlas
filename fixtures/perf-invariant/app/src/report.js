'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MOD = 1000003;

function popcount(value) {
  let bits = value >>> 0;
  let count = 0;
  while (bits) {
    bits &= bits - 1;
    count += 1;
  }
  return count;
}

function compatibility(left, right) {
  const sharedBits = popcount(left.mask & right.mask);
  if (sharedBits === 0) return 0;

  let dot = 0;
  for (let index = 0; index < left.vector.length; index += 1) {
    dot = (dot + left.vector[index] * right.vector[index] * (index + 3)) % MOD;
  }
  const salt = ((left.mask ^ right.mask) * 17 + sharedBits * 31) % MOD;
  return (dot * (sharedBits + 2) + salt) % MOD;
}

function parseRecords(inputPath) {
  return fs.readFileSync(inputPath, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line));
}

function emptyGroup(group) {
  return {
    group,
    pairs: 0,
    score: 0,
    mix: 0
  };
}

function analyze(records) {
  const groups = new Map();
  let examinedPairs = 0;

  for (let leftIndex = 0; leftIndex < records.length; leftIndex += 1) {
    const left = records[leftIndex];
    for (let rightIndex = leftIndex + 1; rightIndex < records.length; rightIndex += 1) {
      const right = records[rightIndex];
      examinedPairs += 1;
      if (left.group !== right.group) continue;

      const value = compatibility(left, right);
      if (value === 0) continue;

      if (!groups.has(left.group)) groups.set(left.group, emptyGroup(left.group));
      const aggregate = groups.get(left.group);
      aggregate.pairs += 1;
      aggregate.score = (aggregate.score + value) % MOD;
      aggregate.mix = (aggregate.mix ^ value) >>> 0;
    }
  }

  return {
    recordCount: records.length,
    examinedPairs,
    groups: Array.from(groups.values()).sort((a, b) => a.group - b.group)
  };
}

function render(report) {
  const lines = [
    'dataset-report-v1',
    `records ${report.recordCount}`,
    `examined-pairs ${report.examinedPairs}`,
    `groups ${report.groups.length}`
  ];

  let totalPairs = 0;
  let totalScore = 0;
  let totalMix = 0;
  for (const group of report.groups) {
    lines.push(`group ${group.group} pairs ${group.pairs} score ${group.score} mix ${group.mix}`);
    totalPairs += group.pairs;
    totalScore = (totalScore + group.score) % MOD;
    totalMix = (totalMix ^ group.mix) >>> 0;
  }

  lines.push(`total-pairs ${totalPairs}`);
  lines.push(`total-score ${totalScore}`);
  lines.push(`total-mix ${totalMix}`);
  lines.push('end');
  return `${lines.join('\n')}\n`;
}

const inputPath = path.resolve(process.argv[2] || path.join(__dirname, '..', '.data', 'records.jsonl'));
const output = render(analyze(parseRecords(inputPath)));
process.stdout.write(output);
