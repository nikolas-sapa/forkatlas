'use strict';

const http = require('node:http');
const cache = require('./cache');
const store = require('./store');

function sendJson(res, status, value) {
  const body = `${JSON.stringify(value)}\n`;
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function cleanPatch(body) {
  const patch = {};
  if (Object.hasOwn(body, 'name') && typeof body.name === 'string') patch.name = body.name;
  if (Object.hasOwn(body, 'priceCents') && Number.isInteger(body.priceCents)) patch.priceCents = body.priceCents;
  if (Object.hasOwn(body, 'stock') && Number.isInteger(body.stock)) patch.stock = body.stock;
  return patch;
}

async function getItem(id) {
  const cached = await cache.get(id);
  if (cached) return cached;
  const fresh = await store.readItem(id);
  if (!fresh) return null;
  cache.fill(id, fresh).catch(() => {});
  return fresh;
}

async function updateItem(id, patch) {
  const current = await store.readItem(id);
  if (!current) return null;
  const next = {
    ...current,
    ...patch,
    id,
    version: current.version + 1
  };
  await store.writeItem(next);
  cache.applyPatch(id, patch, next.version);
  return next;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, { ok: true });
      return;
    }

    const itemMatch = url.pathname.match(/^\/items\/([a-z0-9-]+)$/);
    if (itemMatch && req.method === 'GET') {
      const item = await getItem(itemMatch[1]);
      if (!item) {
        sendJson(res, 404, { error: 'item not found' });
        return;
      }
      sendJson(res, 200, item);
      return;
    }

    if (itemMatch && req.method === 'POST') {
      const patch = cleanPatch(await readBody(req));
      if (Object.keys(patch).length === 0) {
        sendJson(res, 400, { error: 'empty or invalid patch' });
        return;
      }
      const item = await updateItem(itemMatch[1], patch);
      if (!item) {
        sendJson(res, 404, { error: 'item not found' });
        return;
      }
      sendJson(res, 200, item);
      return;
    }

    sendJson(res, 404, { error: 'not found' });
  } catch (error) {
    sendJson(res, 500, { error: error.message });
  }
});

const port = Number(process.env.PORT || 8080);
server.listen(port, '127.0.0.1', () => {
  console.log(`READY ${server.address().port}`);
});
