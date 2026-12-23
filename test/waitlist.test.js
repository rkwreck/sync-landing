import { test } from 'node:test';
import assert from 'node:assert/strict';
import handler, { validateEntry } from '../api/waitlist.js';

test('validates and normalizes contact details', () => {
  assert.equal(validateEntry({ name: ' Alex ', method: 'email', contact: ' Alex@Example.com ' }).contact, 'alex@example.com');
  assert.equal(validateEntry({ name: 'Alex', method: 'phone', contact: '+1 (555) 123-4567' }).contact, '+15551234567');
  for (const value of [{ name: ' ', method: 'email', contact: 'a@b.com' }, { name: 'Alex', method: 'email', contact: 'nope' }, { name: 'Alex', method: 'phone', contact: '5551234567' }, { name: 'Alex', method: 'other', contact: 'a@b.com' }, { name: 'Alex', method: 'email', contact: 'a@b.com', website: 'spam' }]) assert.equal(validateEntry(value), null);
});

test('requires durable storage acknowledgement before success', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.WAITLIST_WEBHOOK_URL;
  const originalSecret = process.env.WAITLIST_WEBHOOK_SECRET;
  function request(changes = {}) { return { method: 'POST', headers: { 'content-type': 'application/json', host: 'sync.example', origin: 'https://sync.example' }, body: { name: 'Alex', method: 'email', contact: 'alex@example.com' }, ...changes }; }
  async function call(req) { const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(data) { this.data = data; return this; } }; await handler(req, res); return res; }
  try {
    delete process.env.WAITLIST_WEBHOOK_URL;
    delete process.env.WAITLIST_WEBHOOK_SECRET;
    assert.equal((await call(request())).code, 503);
    process.env.WAITLIST_WEBHOOK_URL = 'https://example.com/webhook';
    process.env.WAITLIST_WEBHOOK_SECRET = 'test-secret';
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: false }) });
    assert.equal((await call(request())).code, 502);
    globalThis.fetch = async (_url, options) => { const payload = JSON.parse(options.body); assert.equal(payload.secret, 'test-secret'); assert.equal(payload.contact, 'alex@example.com'); return { ok: true, json: async () => ({ ok: true }) }; };
    const saved = await call(request());
    assert.equal(saved.code, 200); assert.deepEqual(saved.data, { ok: true });
    assert.equal((await call(request({ headers: { 'content-type': 'application/json', host: 'sync.example', origin: 'https://unrelated.example' } }))).code, 403);
    assert.equal((await call(request({ method: 'GET' }))).code, 405);
    globalThis.fetch = async () => { throw new Error('offline'); };
    assert.equal((await call(request())).code, 502);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.WAITLIST_WEBHOOK_URL; else process.env.WAITLIST_WEBHOOK_URL = originalUrl;
    if (originalSecret === undefined) delete process.env.WAITLIST_WEBHOOK_SECRET; else process.env.WAITLIST_WEBHOOK_SECRET = originalSecret;
  }
});
