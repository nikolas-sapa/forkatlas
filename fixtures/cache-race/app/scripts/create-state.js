'use strict';

const fs = require('node:fs');
const path = require('node:path');

const appRoot = path.resolve(__dirname, '..');
const stateDir = path.join(appRoot, '.state');

const items = {
  alpha: { id: 'alpha', name: 'Alpha widget', priceCents: 1200, stock: 8, version: 1 },
  beta: { id: 'beta', name: 'Beta widget', priceCents: 1450, stock: 11, version: 1 },
  gamma: { id: 'gamma', name: 'Gamma widget', priceCents: 980, stock: 5, version: 1 },
  delta: { id: 'delta', name: 'Delta widget', priceCents: 2210, stock: 14, version: 1 },
  epsilon: { id: 'epsilon', name: 'Epsilon widget', priceCents: 760, stock: 19, version: 1 },
  zeta: { id: 'zeta', name: 'Zeta widget', priceCents: 1890, stock: 3, version: 1 }
};

fs.mkdirSync(stateDir, { recursive: true });
fs.writeFileSync(
  path.join(stateDir, 'store.json'),
  `${JSON.stringify({ schema: 1, items }, null, 2)}\n`,
  'utf8'
);

const warmUntil = 4102444800000;
const cacheSeed = {
  entries: {
    alpha: { value: items.alpha, expiresAt: warmUntil },
    gamma: { value: items.gamma, expiresAt: warmUntil }
  }
};
fs.writeFileSync(
  path.join(stateDir, 'cache-seed.json'),
  `${JSON.stringify(cacheSeed, null, 2)}\n`,
  'utf8'
);

console.log('cache-race state ready');
