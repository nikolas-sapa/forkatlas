'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const appRoot = path.resolve(__dirname, '..');
const stateDir = process.env.CACHE_RACE_STATE_DIR || path.join(appRoot, '.state');
const seedFile = path.join(stateDir, 'cache-seed.json');
const ttlMs = Number(process.env.CACHE_TTL_MS || 5000);

const entries = new Map();
let seedLoad = null;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function loadSeed() {
  if (!seedLoad) {
    seedLoad = fs.readFile(seedFile, 'utf8')
      .then((raw) => {
        const parsed = JSON.parse(raw);
        for (const [id, entry] of Object.entries(parsed.entries || {})) {
          entries.set(id, {
            value: clone(entry.value),
            expiresAt: entry.expiresAt
          });
        }
      })
      .catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
  }
  return seedLoad;
}

async function get(id) {
  await loadSeed();
  const entry = entries.get(id);
  if (!entry || entry.expiresAt <= Date.now()) return null;
  return clone(entry.value);
}

async function fill(id, value) {
  await loadSeed();
  const snapshot = clone(value);
  await sleep(18);
  entries.set(id, {
    value: snapshot,
    expiresAt: Date.now() + ttlMs
  });
}

function applyPatch(id, patch, version) {
  const entry = entries.get(id);
  if (!entry) return false;
  entries.set(id, {
    value: { ...entry.value, ...patch, version },
    expiresAt: Date.now() + ttlMs
  });
  return true;
}

module.exports = {
  get,
  fill,
  applyPatch
};
