'use strict';

const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const fixtureRoot = path.resolve(process.argv[2] || path.resolve(__dirname, '..'));
const appRoot = path.join(fixtureRoot, 'app');
const workDir = path.join(fixtureRoot, '.verify-work');
const candidatePath = path.join(appRoot, 'src', 'report.js');
const baselinePath = path.join(workDir, 'baseline-report.cjs');
const datasetPath = path.join(appRoot, '.data', 'records.jsonl');
const REFERENCE_SHA256 = '612ae615e5d19669667b09df40064091e0750c61972766dc35c2e2ae137b5efd';

function verdict(pass, detail) {
  process.stdout.write(`${JSON.stringify({ pass, detail })}\n`);
  process.exit(pass ? 0 : 1);
}

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function record(id, group, mask, vector) {
  return JSON.stringify({ id, group, mask, vector });
}

function writeEdgeInputs() {
  const caseDir = path.join(workDir, 'edge-inputs');
  fs.mkdirSync(caseDir, { recursive: true });
  const a = [3, 1, 4, 1, 5, 9, 2, 6, 5, 3, 5, 8];
  const b = [2, 7, 1, 8, 2, 8, 1, 8, 2, 8, 4, 5];
  const c = [9, 7, 5, 3, 1, 2, 4, 6, 8, 10, 12, 14];
  const cases = {
    'empty.jsonl': '',
    'no-overlap.jsonl': [
      record('e0', 0, 1, a),
      record('e1', 0, 2, b),
      record('e2', 1, 1, a),
      record('e3', 0, 4, c)
    ].join('\n') + '\n',
    'duplicate-heavy.jsonl': [
      record('d0', 2, 15, a),
      record('d1', 2, 15, a),
      record('d2', 2, 15, a),
      record('d3', 2, 7, b),
      record('d4', 2, 7, b),
      record('d5', 1, 15, a)
    ].join('\n') + '\n'
  };
  for (const [name, content] of Object.entries(cases)) {
    fs.writeFileSync(path.join(caseDir, name), content, 'utf8');
  }
  return Object.keys(cases).map((name) => path.join(caseDir, name));
}

function runReport(scriptPath, inputPath, timeoutMs) {
  const started = performance.now();
  const result = spawnSync(process.execPath, [scriptPath, inputPath], {
    cwd: appRoot,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 1024 * 1024
  });
  const elapsedMs = performance.now() - started;
  if (result.error) {
    throw new Error(`${path.basename(scriptPath)} on ${path.basename(inputPath)}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${path.basename(scriptPath)} on ${path.basename(inputPath)} exited ${result.status}: ${(result.stderr || '').slice(-240)}`);
  }
  return { stdout: result.stdout, elapsedMs };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function main() {
  try {
    if (!fs.existsSync(datasetPath)) {
      throw new Error('missing generated dataset; prepared fixture state is absent');
    }

    const baseline = runReport(baselinePath, datasetPath, 30000);
    const baselineHash = sha256(baseline.stdout);
    if (baselineHash !== REFERENCE_SHA256) {
      throw new Error(`hidden baseline/reference mismatch: ${baselineHash}`);
    }

    const firstCandidate = runReport(candidatePath, datasetPath, 30000);
    const candidateHash = sha256(firstCandidate.stdout);
    if (candidateHash !== REFERENCE_SHA256) {
      throw new Error(`dataset output sha256 mismatch expected ${REFERENCE_SHA256} got ${candidateHash}`);
    }

    for (const inputPath of writeEdgeInputs()) {
      const expected = runReport(baselinePath, inputPath, 10000).stdout;
      const actual = runReport(candidatePath, inputPath, 10000).stdout;
      if (actual !== expected) {
        throw new Error(`edge input ${path.basename(inputPath)} produced different bytes`);
      }
    }

    const timings = [firstCandidate.elapsedMs];
    for (let run = 0; run < 2; run += 1) {
      const repeated = runReport(candidatePath, datasetPath, 30000);
      if (sha256(repeated.stdout) !== REFERENCE_SHA256) {
        throw new Error(`repeat run ${run + 2} output hash mismatch`);
      }
      timings.push(repeated.elapsedMs);
    }

    const candidateMedianMs = median(timings);
    const speedup = baseline.elapsedMs / candidateMedianMs;
    const detail = `sha256-ok edge-cases-ok baselineMs=${baseline.elapsedMs.toFixed(1)} candidateMedianMs=${candidateMedianMs.toFixed(1)} speedup=${speedup.toFixed(2)}x`;
    if (candidateMedianMs * 10 <= baseline.elapsedMs) {
      verdict(true, detail);
    }
    verdict(false, `${detail}; below 10x requirement`);
  } catch (error) {
    verdict(false, error.message);
  }
}

main();
