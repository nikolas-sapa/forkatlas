'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const appRoot = path.resolve(__dirname, '..');
const stateDir = process.env.CACHE_RACE_STATE_DIR || path.join(appRoot, '.state');
const storeFile = path.join(stateDir, 'store.json');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

async function readStore() {
  const raw = await fs.readFile(storeFile, 'utf8');
  return JSON.parse(raw);
}

async function readItem(id) {
  const data = await readStore();
  const item = data.items[id];
  return item ? clone(item) : null;
}

async function writeItem(item) {
  const data = await readStore();
  data.items[item.id] = clone(item);
  await new Promise((resolve) => setTimeout(resolve, 3));
  await fs.writeFile(storeFile, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  return clone(item);
}

module.exports = {
  readItem,
  writeItem
};
