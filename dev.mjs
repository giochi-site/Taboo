import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/index.html', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
]);
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 4173);
createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname === '/api/room') {
    try {
      const { default: handler } = await import('./api/room.js');
      await handler(req, res);
    } catch (error) {
      console.error(error);
      if (!res.headersSent) res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Il server di gioco non è disponibile.' }));
    }
    return;
  }
  const asset = assets.get(pathname);
  if (!asset || !['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const [file, type] = asset;
    const bytes = await readFile(resolve(import.meta.dirname, 'public', file));
    res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  } catch {
    res.writeHead(404).end();
  }
}).listen(port, host, () => console.log(`Anteprima: http://${host}:${port}/`));
