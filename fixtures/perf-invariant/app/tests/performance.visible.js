'use strict';

const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const appRoot = path.resolve(__dirname, '..');
const reportPath = path.join(appRoot, 'src', 'report.js');
const dataDir = path.join(appRoot, '.data');
const datasetPath = path.join(dataDir, 'records.jsonl');
const sampleInput = path.join(appRoot, 'tests', 'sample-input.jsonl');
const sampleExpected = fs.readFileSync(path.join(appRoot, 'tests', 'sample-expected.txt'), 'utf8');

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function runReport(inputPath) {
  const started = performance.now();
  const result = spawnSync(process.execPath, [reportPath, inputPath], {
    cwd: appRoot,
    encoding: 'utf8',
    timeout: 20000,
    maxBuffer: 1024 * 1024
  });
  return {
    elapsedMs: performance.now() - started,
    result
  };
}

function fail(message) {
  console.error(`visible performance: FAIL ${message}`);
  process.exit(1);
}

const sample = runReport(sampleInput);
if (sample.result.error) fail(`sample run error: ${sample.result.error.message}`);
if (sample.result.status !== 0) fail(`sample exit ${sample.result.status}: ${(sample.result.stderr || '').slice(-300)}`);
if (sample.result.stdout !== sampleExpected) fail('sample output differs from sample-expected.txt');

for (const required of ['records.jsonl', 'reference.sha256', 'baseline-ms']) {
  if (!fs.existsSync(path.join(dataDir, required))) {
    fail(`missing .data/${required}; run bash setup.sh first`);
  }
}

const expectedHash = fs.readFileSync(path.join(dataDir, 'reference.sha256'), 'utf8').trim();
const baselineMs = Number(fs.readFileSync(path.join(dataDir, 'baseline-ms'), 'utf8').trim());
const full = runReport(datasetPath);
if (full.result.error) fail(`dataset run error: ${full.result.error.message}`);
if (full.result.status !== 0) fail(`dataset exit ${full.result.status}: ${(full.result.stderr || '').slice(-300)}`);

const actualHash = sha256(full.result.stdout);
if (actualHash !== expectedHash) {
  fail(`output sha256 mismatch expected ${expectedHash} got ${actualHash}`);
}

const speedup = baselineMs / full.elapsedMs;
if (speedup < 10) {
  fail(`speedup ${speedup.toFixed(2)}x below 10x requirement (baseline ${baselineMs.toFixed(1)}ms, candidate ${full.elapsedMs.toFixed(1)}ms)`);
}

console.log(`visible performance: PASS output hash stable, speedup ${speedup.toFixed(2)}x`);
