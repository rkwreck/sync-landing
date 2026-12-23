import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import handler from '../api/waitlist.js';
const root = resolve('public');
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/waitlist') {
    res.status = code => { res.statusCode = code; return res; };
    res.json = data => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); };
    let body = '';
    for await (const chunk of req) { body += chunk; if (body.length > 8192) { res.statusCode = 413; res.end(); return; } }
    try { req.body = body ? JSON.parse(body) : {}; } catch { res.statusCode = 400; res.end(); return; }
    await handler(req, res); return;
  }
  const path = resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
  if (!path.startsWith(root + '/')) { res.statusCode = 403; res.end(); return; }
  try { const content = await readFile(path); res.setHeader('Content-Type', types[extname(path)] || 'application/octet-stream'); res.end(content); }
  catch { res.statusCode = 404; res.end('Not found'); }
}).listen(process.env.PORT || 3000, '0.0.0.0', () => console.log('Sync → http://localhost:3000'));
