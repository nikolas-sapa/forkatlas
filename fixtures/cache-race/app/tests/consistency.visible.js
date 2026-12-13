'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');

const appRoot = path.resolve(__dirname, '..');
const serverPath = path.join(appRoot, 'src', 'server.js');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
    const timer = setTimeout(() => reject(new Error(`server did not become ready: ${stderr || stdout}`)), 5000);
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

function sameTuple(actual, expected) {
  return actual
    && actual.id === expected.id
    && actual.name === expected.name
    && actual.priceCents === expected.priceCents
    && actual.stock === expected.stock
    && actual.version === expected.version;
}

async function main() {
  const { child, ready } = startServer();
  try {
    const port = await ready;
    const racingRead = request(port, 'GET', '/items/beta');
    await sleep(8);
    const racingWrite = request(port, 'POST', '/items/beta', { priceCents: 1510, stock: 10 });
    const [, writeResult] = await Promise.all([racingRead, racingWrite]);

    if (writeResult.status !== 200) {
      console.error(`visible consistency: FAIL write status ${writeResult.status}`);
      process.exitCode = 1;
      return;
    }

    await sleep(35);
    const confirm = await request(port, 'GET', '/items/beta');
    if (!sameTuple(confirm.body, writeResult.body)) {
      console.error(`visible consistency: FAIL read-after-write mismatch expected ${JSON.stringify(writeResult.body)} got ${JSON.stringify(confirm.body)}`);
      process.exitCode = 1;
      return;
    }

    console.log('visible consistency: PASS');
  } catch (error) {
    console.error(`visible consistency: FAIL ${error.message}`);
    process.exitCode = 1;
  } finally {
    child.kill('SIGTERM');
  }
}

main();
