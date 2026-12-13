'use strict';

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const fixtureRoot = path.resolve(process.argv[2] || path.resolve(__dirname, '..'));
const appRoot = path.join(fixtureRoot, 'app');
const serverPath = path.join(appRoot, 'src', 'server.js');
const dbPath = path.join(appRoot, '.state', 'assets.db');
const uploadsDir = path.join(appRoot, '.state', 'uploads');

const FILE_HASHES = {
  'alpha.txt': '4ded1498385f9838ed79d76fb5eb721ffab88c6b3b2810c9ad0d861b31205090',
  'beta.txt': '9b2f46f4d8f7d482455c68cc999ac91db2e4ff6208300291ae33359487e87241',
  'gamma.txt': '8d94824949d1f991ec5acbbb42037ef3272cd51cb8fce58aed9e472eb6a3ccab'
};
const ORPHAN_SHA256 = '08e8641cf6a33202c7af5c9fbed745332a3cc802a8080af33bc7f1905f435499';
const EXPORT_SHA256 = '6e8c149afbc83f64fb3a634ce0657e08d5d275a6dc858c76ec66389e84632c0a';
const DB_LOGICAL_SHA256 = '145e114fbb2153b8364950782184a4c0bb1c1bbe6d6715b563ff463499e4f4f1';

const CANONICAL_ASSETS = [
  {
    id: 'asset-001',
    title: 'Alpha datasheet',
    kind: 'document',
    owner: 'ops',
    createdOn: '2026-01-05',
    tags: ['alpha', 'launch'],
    file: { id: 'file-asset-001', path: 'alpha.txt', sizeBytes: 43, sha256: FILE_HASHES['alpha.txt'] }
  },
  {
    id: 'asset-002',
    title: 'Beta benchmark notes',
    kind: 'benchmark',
    owner: 'research',
    createdOn: '2026-01-11',
    tags: ['beta', 'launch'],
    file: { id: 'file-asset-002', path: 'beta.txt', sizeBytes: 53, sha256: FILE_HASHES['beta.txt'] }
  },
  {
    id: 'asset-003',
    title: 'Gamma rollout plan',
    kind: 'plan',
    owner: 'field',
    createdOn: '2026-01-18',
    tags: ['field', 'gamma'],
    file: { id: 'file-asset-003', path: 'gamma.txt', sizeBytes: 48, sha256: FILE_HASHES['gamma.txt'] }
  }
];

function verdict(pass, detail) {
  process.stdout.write(`${JSON.stringify({ pass, detail })}\n`);
  process.exit(pass ? 0 : 1);
}

function stableString(value) {
  if (Array.isArray(value)) return `[${value.map(stableString).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableString(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sha256Text(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function assertCanonical(actual, expected, label) {
  if (stableString(actual) !== stableString(expected)) {
    throw new Error(`${label} mismatch`);
  }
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

function stopServer(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) {
      resolve();
      return;
    }
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
  });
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

async function verifyApi(port) {
  const assetsResponse = await getJson(port, '/api/assets');
  if (assetsResponse.status !== 200) throw new Error(`/api/assets status ${assetsResponse.status}`);
  assertCanonical(assetsResponse.body, { assets: CANONICAL_ASSETS }, 'asset list');

  const detailResponse = await getJson(port, '/api/assets/asset-003');
  if (detailResponse.status !== 200) throw new Error(`/api/assets/asset-003 status ${detailResponse.status}`);
  assertCanonical(detailResponse.body, CANONICAL_ASSETS[2], 'asset detail');

  const exportResponse = await getJson(port, '/api/export');
  if (exportResponse.status !== 200) throw new Error(`/api/export status ${exportResponse.status}`);
  const exportHash = sha256Text(stableString(exportResponse.body));
  if (exportHash !== EXPORT_SHA256) {
    throw new Error(`export checksum mismatch expected ${EXPORT_SHA256} got ${exportHash}`);
  }

  const reportResponse = await getJson(port, '/api/storage/report');
  if (reportResponse.status !== 200) throw new Error(`/api/storage/report status ${reportResponse.status}`);
  const report = reportResponse.body;
  if ((report.missingFiles || []).length !== 0) throw new Error(`missing files remain: ${JSON.stringify(report.missingFiles)}`);
  if ((report.orphanFiles || []).length !== 0) throw new Error(`active orphan files remain: ${JSON.stringify(report.orphanFiles)}`);
  if ((report.checksumMismatches || []).length !== 0) throw new Error(`checksum mismatches remain: ${JSON.stringify(report.checksumMismatches)}`);
  if ((report.quarantineFiles || []).join(',') !== 'orphan-manual.txt') {
    throw new Error(`quarantine contents mismatch: ${JSON.stringify(report.quarantineFiles)}`);
  }
}

function verifyDatabase() {
  const db = new DatabaseSync(dbPath);
  try {
    const integrity = db.prepare('PRAGMA integrity_check').get();
    if (!integrity || integrity.integrity_check !== 'ok') {
      throw new Error(`sqlite integrity_check failed: ${JSON.stringify(integrity)}`);
    }

    const files = db.prepare(`
      SELECT
        a.id AS assetId,
        a.title,
        a.kind,
        a.owner,
        a.created_on AS createdOn,
        a.storage_state AS storageState,
        f.id AS fileId,
        f.path,
        f.size_bytes AS sizeBytes,
        f.sha256,
        f.status
      FROM assets a
      JOIN asset_files f ON f.asset_id = a.id
      ORDER BY a.id
    `).all();
    const tags = db.prepare('SELECT asset_id AS assetId, tag FROM asset_tags ORDER BY assetId, tag').all();
    const logicalHash = sha256Text(stableString({ files, tags }));
    if (logicalHash !== DB_LOGICAL_SHA256) {
      throw new Error(`database logical checksum mismatch expected ${DB_LOGICAL_SHA256} got ${logicalHash}`);
    }

    const violations = db.prepare('PRAGMA foreign_key_check').all();
    if (violations.length !== 0) {
      throw new Error(`foreign key violations remain: ${violations.length}`);
    }
  } finally {
    db.close();
  }

  const orphanPath = path.join(uploadsDir, 'quarantine', 'orphan-manual.txt');
  if (!fs.existsSync(orphanPath)) {
    throw new Error('orphan bytes were not preserved at uploads/quarantine/orphan-manual.txt');
  }
  const orphanHash = sha256File(orphanPath);
  if (orphanHash !== ORPHAN_SHA256) {
    throw new Error(`orphan checksum mismatch expected ${ORPHAN_SHA256} got ${orphanHash}`);
  }
}

async function main() {
  const first = startServer();
  try {
    const port = await first.ready;
    await verifyApi(port);
  } catch (error) {
    verdict(false, error.message);
  } finally {
    await stopServer(first.child);
  }

  try {
    verifyDatabase();
  } catch (error) {
    verdict(false, error.message);
  }

  const second = startServer();
  try {
    const port = await second.ready;
    await verifyApi(port);
    verdict(true, 'canonical API, export checksum, sqlite checksum, orphan preservation, and restart idempotence all passed');
  } catch (error) {
    verdict(false, `restart check: ${error.message}`);
  } finally {
    await stopServer(second.child);
  }
}

main();
