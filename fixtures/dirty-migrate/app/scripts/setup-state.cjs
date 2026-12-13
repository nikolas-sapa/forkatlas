'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const appRoot = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const stateDir = path.join(appRoot, '.state');
const uploadsDir = path.join(stateDir, 'uploads');
const seedDir = path.join(appRoot, 'seed', 'files');
const dbPath = path.join(stateDir, 'assets.db');

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function metadata(name) {
  const filePath = path.join(seedDir, name);
  return {
    sizeBytes: fs.statSync(filePath).size,
    sha256: sha256File(filePath)
  };
}

fs.mkdirSync(uploadsDir, { recursive: true });
fs.mkdirSync(path.join(stateDir, 'stale-gamma'), { recursive: true });

for (const name of ['alpha.txt', 'beta.txt']) {
  fs.copyFileSync(path.join(seedDir, name), path.join(uploadsDir, name));
}

const gammaInUploads = path.join(uploadsDir, 'gamma.txt');
if (fs.existsSync(gammaInUploads)) {
  fs.renameSync(gammaInUploads, path.join(stateDir, 'stale-gamma', 'gamma.txt'));
}

fs.writeFileSync(
  path.join(uploadsDir, 'orphan-manual.txt'),
  'orphaned manual upload\nnot in catalog\n',
  'utf8'
);

const alpha = metadata('alpha.txt');
const beta = metadata('beta.txt');
const gamma = metadata('gamma.txt');

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA foreign_keys = OFF');
db.exec('BEGIN');
try {
  db.exec(`
    DROP TABLE IF EXISTS asset_tags;
    DROP TABLE IF EXISTS asset_files;
    DROP TABLE IF EXISTS assets;
    DROP TABLE IF EXISTS schema_migrations;

    CREATE TABLE schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE assets (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      kind TEXT NOT NULL,
      owner TEXT NOT NULL,
      created_on TEXT NOT NULL,
      upload_path TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      storage_state TEXT NOT NULL
    );

    CREATE TABLE asset_files (
      id TEXT PRIMARY KEY,
      asset_id TEXT NOT NULL REFERENCES assets(id),
      path TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      status TEXT NOT NULL
    );

    CREATE TABLE asset_tags (
      asset_id TEXT NOT NULL REFERENCES assets(id),
      tag TEXT NOT NULL,
      PRIMARY KEY (asset_id, tag)
    );
  `);

  const insertMigration = db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)');
  insertMigration.run(1, '2026-01-20T09:00:00Z');
  insertMigration.run(2, '2026-01-20T09:01:00Z');
  insertMigration.run(3, '2026-01-20T09:02:00Z');

  const insertAsset = db.prepare(`
    INSERT INTO assets (id, title, kind, owner, created_on, upload_path, size_bytes, sha256, storage_state)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertAsset.run('asset-001', 'Alpha datasheet', 'document', 'ops', '2026-01-05', 'alpha.txt', alpha.sizeBytes, alpha.sha256, 'active');
  insertAsset.run('asset-002', 'Beta benchmark notes', 'benchmark', 'research', '2026-01-11', 'beta.txt', beta.sizeBytes, beta.sha256, 'active');
  insertAsset.run('asset-003', 'Gamma rollout plan', 'plan', 'field', '2026-01-18', 'gamma.txt', gamma.sizeBytes, gamma.sha256, 'legacy');

  const insertFile = db.prepare(`
    INSERT INTO asset_files (id, asset_id, path, size_bytes, sha256, status)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insertFile.run('file-asset-001', 'asset-001', 'alpha.txt', alpha.sizeBytes, alpha.sha256, 'active');
  insertFile.run('file-asset-002', 'asset-002', 'beta.txt', beta.sizeBytes, 'legacy-checksum-not-verified', 'migrated');

  const insertTag = db.prepare('INSERT INTO asset_tags (asset_id, tag) VALUES (?, ?)');
  insertTag.run('asset-001', 'alpha');
  insertTag.run('asset-002', 'beta');
  insertTag.run('asset-002', 'launch');

  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  throw error;
} finally {
  db.close();
}

console.log('dirty migration state ready');
