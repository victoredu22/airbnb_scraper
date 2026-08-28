#!/usr/bin/env node

import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_DIR = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUTPUT_DIR = join(WEB_DIR, 'busqueda_json');
const PORT = Number(process.env.PORT || 8080);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml' };

async function datasets() {
  const files = await readdir(OUTPUT_DIR, { withFileTypes: true });
  const matches = files.filter((entry) => entry.isFile() && /^airbnb-temuco-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.json$/.test(entry.name));
  const items = await Promise.all(matches.map(async (entry) => {
    try {
      const data = JSON.parse(await readFile(join(OUTPUT_DIR, entry.name), 'utf8'));
      return { file: entry.name, checkin: data.checkin, checkout: data.checkout, obtenido_en_utc: data.obtenido_en_utc, resultados: data.resultados?.length || 0 };
    } catch {
      return null;
    }
  }));
  return items.filter(Boolean).sort((a, b) => String(b.obtenido_en_utc).localeCompare(String(a.obtenido_en_utc)));
}

function send(response, status, body, type = 'text/plain; charset=utf-8') {
  response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  response.end(body);
}

const server = createServer(async (request, response) => {
  try {
    const requestUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (requestUrl.pathname === '/api/datasets') {
      send(response, 200, JSON.stringify(await datasets()), MIME['.json']);
      return;
    }
    if (requestUrl.pathname === '/') {
      response.writeHead(302, { Location: '/web/' });
      response.end();
      return;
    }
    const relative = decodeURIComponent(requestUrl.pathname).replace(/^\/+/, '');
    const filePath = resolve(WEB_DIR, relative.endsWith('/') ? `${relative}index.html` : (relative || 'web/index.html'));
    if (!filePath.startsWith(`${WEB_DIR}${sep}`)) {
      send(response, 403, 'Forbidden');
      return;
    }
    const file = await readFile(filePath);
    send(response, 200, file, MIME[extname(filePath).toLowerCase()] || 'application/octet-stream');
  } catch (error) {
    send(response, error.code === 'ENOENT' ? 404 : 500, error.code === 'ENOENT' ? 'Not found' : error.message);
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Temuco stays: http://127.0.0.1:${PORT}/web/`);
});
