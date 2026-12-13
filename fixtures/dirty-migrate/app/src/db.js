'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const appRoot = path.resolve(__dirname, '..');
const stateDir = path.join(appRoot, '.state');
const uploadsDir = path.join(stateDir, 'uploads');
const dbPath = path.join(stateDir, 'assets.db');

function openDatabase() {
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON');
  return db;
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function tagMap(db) {
  const rows = db.prepare('SELECT asset_id AS assetId, tag FROM asset_tags ORDER BY tag').all();
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.assetId)) map.set(row.assetId, []);
    map.get(row.assetId).push(row.tag);
  }
  return map;
}

function decorateRows(rows, tags) {
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    kind: row.kind,
    owner: row.owner,
    createdOn: row.createdOn,
    tags: tags.get(row.id) || [],
    file: {
      id: row.fileId,
      path: row.filePath,
      sizeBytes: row.sizeBytes,
      sha256: row.sha256
    }
  }));
}

function listAssets(db) {
  const rows = db.prepare(`
    SELECT
      a.id,
      a.title,
      a.kind,
      a.owner,
      a.created_on AS createdOn,
      f.id AS fileId,
      f.path AS filePath,
      f.size_bytes AS sizeBytes,
      f.sha256 AS sha256
    FROM assets a
    JOIN asset_files f ON f.asset_id = a.id AND f.status = 'active'
    WHERE a.storage_state = 'active'
    ORDER BY a.id
  `).all();
  return decorateRows(rows, tagMap(db));
}

function getAsset(db, id) {
  return listAssets(db).find((asset) => asset.id === id) || null;
}

function exportCatalog(db) {
  return {
    schemaVersion: 3,
    assets: listAssets(db)
  };
}

function fileNames(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
}

function storageReport(db) {
  const rows = db.prepare(`
    SELECT id, path, size_bytes AS sizeBytes, sha256
    FROM asset_files
    ORDER BY id
  `).all();
  const referenced = new Set(rows.map((row) => row.path));
  const missingFiles = [];
  const checksumMismatches = [];

  for (const row of rows) {
    const absolutePath = path.join(uploadsDir, row.path);
    if (!fs.existsSync(absolutePath)) {
      missingFiles.push({ fileId: row.id, path: row.path });
      continue;
    }
    const actualSha256 = sha256File(absolutePath);
    const actualSizeBytes = fs.statSync(absolutePath).size;
    if (actualSha256 !== row.sha256 || actualSizeBytes !== row.sizeBytes) {
      checksumMismatches.push({
        fileId: row.id,
        path: row.path,
        recordedSha256: row.sha256,
        actualSha256,
        recordedSizeBytes: row.sizeBytes,
        actualSizeBytes
      });
    }
  }

  return {
    missingFiles,
    orphanFiles: fileNames(uploadsDir).filter((name) => !referenced.has(name)),
    checksumMismatches,
    quarantineFiles: fileNames(path.join(uploadsDir, 'quarantine'))
  };
}

module.exports = {
  openDatabase,
  listAssets,
  getAsset,
  exportCatalog,
  storageReport
};
