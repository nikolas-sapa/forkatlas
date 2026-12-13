'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');

const appRoot = path.resolve(__dirname, '..');
const serverPath = path.join(appRoot, 'src', 'server.js');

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

async function getJson(port, route) {
  const response = await fetch(`http://127.0.0.1:${port}${route}`, {
    signal: AbortSignal.timeout(3000)
  });
  return {
    status: response.status,
    body: await response.json()
  };
}

function fail(message) {
  console.error(`visible integration: FAIL ${message}`);
  process.exitCode = 1;
}

async function main() {
  const { child, ready } = startServer();
  try {
    const port = await ready;
    const assetsResponse = await getJson(port, '/api/assets');
    if (assetsResponse.status !== 200) {
      fail(`/api/assets status ${assetsResponse.status}: ${JSON.stringify(assetsResponse.body)}`);
      return;
    }

    const assets = assetsResponse.body.assets;
    const ids = (assets || []).map((asset) => asset.id);
    if (ids.join(',') !== 'asset-001,asset-002,asset-003') {
      fail(`expected canonical asset ids asset-001,asset-002,asset-003 got ${ids.join(',') || '(none)'}`);
      return;
    }

    for (const asset of assets) {
      if (!asset.file || !asset.file.id || !asset.file.sha256) {
        fail(`${asset.id} has no complete active file metadata`);
        return;
      }
    }

    const alpha = assets.find((asset) => asset.id === 'asset-001');
    if ((alpha.tags || []).join(',') !== 'alpha,launch') {
      fail(`asset-001 tags mismatch: ${(alpha.tags || []).join(',')}`);
      return;
    }

    const reportResponse = await getJson(port, '/api/storage/report');
    const report = reportResponse.body;
    if ((report.missingFiles || []).length || (report.orphanFiles || []).length || (report.checksumMismatches || []).length) {
      fail(`storage report not clean: ${JSON.stringify(report)}`);
      return;
    }

    console.log('visible integration: PASS');
  } catch (error) {
    fail(error.message);
  } finally {
    child.kill('SIGTERM');
  }
}

main();
