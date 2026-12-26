import http from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import handler from '../api/waitlist.js';
// Load server-only local settings without exposing them to the browser.
try {
  const localSettings = await readFile('.env', 'utf8');
  for (const line of localSettings.split(/\r?\n/)) {
    const match = line.match(/^(WAITLIST_WEBHOOK_URL|WAITLIST_WEBHOOK_SECRET|WAITLIST_EXISTENCE_CHECKS|WAITLIST_EMAIL_PROVIDER|IPQS_API_KEY|ZEROBOUNCE_API_KEY|TWILIO_API_KEY|TWILIO_API_SECRET)=(.*)$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
} catch (error) { if (error.code !== 'ENOENT') throw error; }
const root = resolve('public');
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/waitlist') {
    res.status = code => { res.statusCode = code; return res; };
    res.json = data => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); };
    let body = '';
    for await (const chunk of req) { body += chunk; if (body.length > 8192) { res.statusCode = 413; res.end(); return; } }
    req.body = body || '{}';
    await handler(req, res); return;
  }
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { res.statusCode = 400; res.end(); return; }
  // Refuse private paths even if an accidental copy appears under public/.
  if (pathname.split('/').some(part => part.startsWith('.') || ['api', 'lib', 'scripts', 'node_modules', 'data'].includes(part))) { res.statusCode = 404; res.end('Not found'); return; }
  const path = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!path.startsWith(root + '/')) { res.statusCode = 403; res.end(); return; }
  try {
    const actualPath = await realpath(path);
    if (!actualPath.startsWith(root + '/')) { res.statusCode = 403; res.end(); return; }
    const content = await readFile(actualPath); res.setHeader('Content-Type', types[extname(path)] || 'application/octet-stream'); res.end(content);
  }
  catch { res.statusCode = 404; res.end('Not found'); }
}).listen(process.env.PORT || 3000, '127.0.0.1', () => console.log('Sync → http://localhost:3000'));
