'use strict';

const http = require('node:http');
const {
  openDatabase,
  listAssets,
  getAsset,
  exportCatalog,
  storageReport
} = require('./db');

const db = openDatabase();

function sendJson(res, status, value) {
  const body = `${JSON.stringify(value)}\n`;
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(body)
  });
  res.end(body);
}

const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');

    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/assets') {
      sendJson(res, 200, { assets: listAssets(db) });
      return;
    }

    const assetMatch = url.pathname.match(/^\/api\/assets\/([^/]+)$/);
    if (req.method === 'GET' && assetMatch) {
      const asset = getAsset(db, decodeURIComponent(assetMatch[1]));
      if (!asset) {
        sendJson(res, 404, { error: 'asset not found' });
        return;
      }
      sendJson(res, 200, asset);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/storage/report') {
      sendJson(res, 200, storageReport(db));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/export') {
      sendJson(res, 200, exportCatalog(db));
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
