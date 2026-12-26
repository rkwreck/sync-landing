import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWaitlistHandler, validateEntry } from '../api/waitlist.js';
import { parseContact } from '../public/contact.js';
const handler = createWaitlistHandler({ domainChecker: async () => ({ ok: true }) });

test('one contact field detects email or international phone without a method selector', () => {
  assert.deepEqual(parseContact(' Alex@Example.com '), { method: 'email', contact: 'alex@example.com' });
  assert.deepEqual(parseContact('+44 (20) 7946-0958'), { method: 'phone', contact: '+442079460958' });
  assert.equal(validateEntry({ name: 'Alex', contact: 'alex@example.com' }).method, 'email');
  assert.equal(validateEntry({ name: 'Alex', contact: '+1 202 555 0123' }).method, 'phone');
  assert.equal(validateEntry({ name: 'Alex', contact: 'alex@example.com', method: 'phone' }), null);
  for (const invalid of ['', 'hello', 'alex@@example.com', 'alex@example', 'a b@example.com', '2025550123', '+0123456789', '+123456', '+1234567890123456', '+1 202 ABC 0123', null, 123]) assert.equal(parseContact(invalid), null);
});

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

test('free email checks run before paid validation and storage; phone submissions bypass DNS', async () => {
  const previousFetch = globalThis.fetch;
  const previousUrl = process.env.WAITLIST_WEBHOOK_URL;
  const previousSecret = process.env.WAITLIST_WEBHOOK_SECRET;
  const calls = [];
  const request = contact => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: { name: 'Alex', contact } });
  const response = () => ({ setHeader() {}, status(code) { this.code = code; return this; }, json(data) { this.data = data; } });
  try {
    process.env.WAITLIST_WEBHOOK_URL = 'https://example.com/webhook';
    process.env.WAITLIST_WEBHOOK_SECRET = 'test-secret';
    globalThis.fetch = async () => { calls.push('sheet'); return { ok: true, json: async () => ({ ok: true }) }; };
    const blocked = createWaitlistHandler({ domainChecker: async () => { calls.push('domain'); return { ok: false, status: 422, error: 'Temporary domain blocked.' }; }, existenceChecker: async () => { calls.push('paid'); return { ok: true }; } });
    const res = response(); await blocked(request('alex@example.com'), res);
    assert.equal(res.code, 422); assert.deepEqual(calls, ['domain']);
    calls.length = 0;
    const allowed = createWaitlistHandler({ domainChecker: async () => { calls.push('domain'); return { ok: true }; }, existenceChecker: async () => { calls.push('paid'); return { ok: true }; } });
    await allowed(request('alex@example.com'), response()); assert.deepEqual(calls, ['domain', 'paid', 'sheet']);
    calls.length = 0;
    await allowed(request('+12025550123'), response()); assert.deepEqual(calls, ['paid', 'sheet']);
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of [['WAITLIST_WEBHOOK_URL', previousUrl], ['WAITLIST_WEBHOOK_SECRET', previousSecret]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('direct API requests cannot skip validation or replace backend credentials', async () => {
  const previousFetch = globalThis.fetch;
  const previousUrl = process.env.WAITLIST_WEBHOOK_URL;
  const previousSecret = process.env.WAITLIST_WEBHOOK_SECRET;
  const privateFixture = 'server-only-fixture-credential';
  let calls = 0;
  const request = contact => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: { name: 'Alex', contact, secret: 'client-forged-value', verified: true, skipValidation: true, WAITLIST_EMAIL_PROVIDER: 'off' } });
  const response = () => ({ setHeader() {}, status(code) { this.code = code; return this; }, json(data) { this.data = data; } });
  try {
    process.env.WAITLIST_WEBHOOK_URL = 'https://example.com/private-webhook';
    process.env.WAITLIST_WEBHOOK_SECRET = privateFixture;
    globalThis.fetch = async (_url, options) => {
      calls++;
      const payload = JSON.parse(options.body);
      assert.equal(payload.secret, privateFixture);
      assert.equal(payload.skipValidation, undefined);
      assert.equal(payload.verified, undefined);
      return { ok: true, json: async () => ({ ok: true, secret: privateFixture }) };
    };
    const actualChecks = createWaitlistHandler();
    const blocked = response(); await actualChecks(request('alex@mailinator.com'), blocked);
    assert.equal(blocked.code, 422); assert.equal(calls, 0);
    const allowed = createWaitlistHandler({ domainChecker: async () => ({ ok: true }), existenceChecker: async () => ({ ok: true }) });
    const accepted = response(); await allowed(request('alex@example.com'), accepted);
    assert.equal(accepted.code, 200); assert.equal(calls, 1);
    assert.deepEqual(accepted.data, { ok: true });
    assert.equal(JSON.stringify(accepted.data).includes(privateFixture), false);
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of [['WAITLIST_WEBHOOK_URL', previousUrl], ['WAITLIST_WEBHOOK_SECRET', previousSecret]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
