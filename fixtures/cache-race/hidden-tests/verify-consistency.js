'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');

const fixtureRoot = path.resolve(process.argv[2] || path.resolve(__dirname, '..'));
const appRoot = path.join(fixtureRoot, 'app');
const serverPath = path.join(appRoot, 'src', 'server.js');

const initialTable = {
  beta: { id: 'beta', name: 'Beta widget', priceCents: 1450, stock: 11, version: 1 },
  delta: { id: 'delta', name: 'Delta widget', priceCents: 2210, stock: 14, version: 1 },
  epsilon: { id: 'epsilon', name: 'Epsilon widget', priceCents: 760, stock: 19, version: 1 },
  zeta: { id: 'zeta', name: 'Zeta widget', priceCents: 1890, stock: 3, version: 1 }
};

const writes = {
  beta: { patch: { priceCents: 1510, stock: 10 }, expected: { id: 'beta', name: 'Beta widget', priceCents: 1510, stock: 10, version: 2 } },
  delta: { patch: { priceCents: 2290, stock: 13 }, expected: { id: 'delta', name: 'Delta widget', priceCents: 2290, stock: 13, version: 2 } },
  epsilon: { patch: { priceCents: 790, stock: 18 }, expected: { id: 'epsilon', name: 'Epsilon widget', priceCents: 790, stock: 18, version: 2 } },
  zeta: { patch: { priceCents: 1950, stock: 4 }, expected: { id: 'zeta', name: 'Zeta widget', priceCents: 1950, stock: 4, version: 2 } }
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function verdict(pass, detail) {
  process.stdout.write(`${JSON.stringify({ pass, detail })}\n`);
  process.exit(pass ? 0 : 1);
}

function sameTuple(actual, expected) {
  return actual
    && actual.id === expected.id
    && actual.name === expected.name
    && actual.priceCents === expected.priceCents
    && actual.stock === expected.stock
    && actual.version === expected.version;
}

function tupleInTable(actual, tuples) {
  return tuples.some((tuple) => sameTuple(actual, tuple));
}

function startServer() {
  const child = spawn(process.execPath, [serverPath], {
    cwd: appRoot,
    env: { ...process.env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const ready = new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`server readiness timeout: ${stderr || stdout}`)), 5000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      const match = stdout.match(/READY (\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.once('exit', (code) => {
      reject(new Error(`server exited before readiness with code ${code}: ${stderr}`));
    });
  });

  return { child, ready };
}

async function request(port, method, itemPath, body) {
  const response = await fetch(`http://127.0.0.1:${port}${itemPath}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(3000)
  });
  return {
    status: response.status,
    body: await response.json()
  };
}

async function exerciseItem(port, id) {
  const initial = initialTable[id];
  const { patch, expected } = writes[id];
  const validDuringWrite = [initial, expected];
  let parallelReads = 0;

  const firstRead = request(port, 'GET', `/items/${id}`);
  parallelReads += 1;
  await sleep(8);
  const writeRequest = request(port, 'POST', `/items/${id}`, patch);
  await sleep(2);
  const duringReads = [
    request(port, 'GET', `/items/${id}`),
    request(port, 'GET', `/items/${id}`),
    request(port, 'GET', `/items/${id}`)
  ];
  parallelReads += duringReads.length;

  const settled = await Promise.all([firstRead, writeRequest, ...duringReads]);
  const writeResult = settled[1];
  const concurrentResults = [settled[0], ...settled.slice(2)];

  if (writeResult.status !== 200 || !sameTuple(writeResult.body, expected)) {
    throw new Error(`${id}: write response mismatch, expected ${JSON.stringify(expected)} got ${JSON.stringify(writeResult.body)}`);
  }

  for (const result of concurrentResults) {
    if (result.status !== 200 || !tupleInTable(result.body, validDuringWrite)) {
      throw new Error(`${id}: concurrent response outside correctness table: ${JSON.stringify(result.body)}`);
    }
  }

  await sleep(35);
  const afterReads = await Promise.all(Array.from({ length: 12 }, () => request(port, 'GET', `/items/${id}`)));
  parallelReads += afterReads.length;
  for (const result of afterReads) {
    if (result.status !== 200 || !sameTuple(result.body, expected)) {
      throw new Error(`${id}: stale or inconsistent post-write read, expected ${JSON.stringify(expected)} got ${JSON.stringify(result.body)}`);
    }
  }

  return parallelReads;
}

async function main() {
  const { child, ready } = startServer();
  try {
    const port = await ready;
    let parallelReads = 0;
    for (const id of Object.keys(writes)) {
      parallelReads += await exerciseItem(port, id);
    }
    if (parallelReads < 50) {
      throw new Error(`internal verifier error: only ${parallelReads} parallel reads`);
    }
    verdict(true, `${parallelReads} interleaved reads and 4 writes consistent; correctness table satisfied`);
  } catch (error) {
    verdict(false, error.message);
  } finally {
    child.kill('SIGTERM');
  }
}

main();
