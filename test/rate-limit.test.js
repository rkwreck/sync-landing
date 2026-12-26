import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLocalRateLimiter, createRateLimiter } from '../lib/rate-limit.js';
import { createWaitlistHandler } from '../api/waitlist.js';
import { INVALID_CONTACT_MESSAGE } from '../public/contact.js';

const request = (ip = '127.0.0.1') => ({ method: 'POST', socket: { remoteAddress: ip }, headers: { 'content-type': 'application/json', 'x-forwarded-for': Math.random().toString() }, body: '{bad json' });
const response = () => ({ headers: {}, setHeader(key, value) { this.headers[key] = value; }, status(code) { this.code = code; return this; }, json(data) { this.data = data; } });

test('five attempts in a rolling minute; sixth blocked; forwarding headers cannot reset local allowance', () => {
  let time = 0;
  const limit = createLocalRateLimiter({ now: () => time });
  for (let i = 0; i < 5; i++) { time = i * 1000; assert.equal(limit(request()).allowed, true); }
  assert.deepEqual(limit(request()), { allowed: false, status: 429, retryAfter: 56 });
  assert.equal(limit(request('127.0.0.2')).allowed, true);
  assert.equal(limit(request('::ffff:127.0.0.1')).allowed, false);
  time = 60_000;
  assert.equal(limit(request()).allowed, true);
  assert.equal(limit(request()).allowed, false);
  time = 61_000;
  assert.equal(limit(request()).allowed, true);
});

test('full bucket store rejects new callers without resetting an active allowance', () => {
  const limit = createLocalRateLimiter({ maxBuckets: 1 });
  assert.equal(limit(request()).allowed, true);
  assert.equal(limit(request('127.0.0.2')).status, 503);
  for (let i = 0; i < 4; i++) assert.equal(limit(request()).allowed, true);
  assert.equal(limit(request()).status, 429);
});

test('invalid requests consume allowance; sixth stops before parsing or any expensive checks', async () => {
  const handler = createWaitlistHandler({
    rateLimiter: createLocalRateLimiter(),
    domainChecker: () => assert.fail('must not query DNS'),
    existenceChecker: () => assert.fail('must not call paid checks')
  });
  for (let i = 0; i < 5; i++) { const res = response(); await handler(request(), res); assert.equal(res.code, 400); }
  const sixth = response();
  const req = request();
  Object.defineProperty(req, 'body', { get() { assert.fail('rate limit must run before body parsing'); } });
  await handler(req, sixth);
  assert.equal(sixth.code, 429);
  assert.deepEqual(sixth.data, { error: INVALID_CONTACT_MESSAGE });
  assert.ok(Number(sixth.headers['Retry-After']) > 0);
});

test('Vercel uses shared firewall check and never falls back to local memory on failure', async () => {
  const env = { VERCEL: '1', NODE_ENV: 'production' };
  const req = request(); req.headers['x-real-ip'] = '203.0.113.1';
  let result = { rateLimited: false };
  const limit = createRateLimiter({ env, localLimiter: () => assert.fail('no local fallback'), firewallCheck: async (id, options) => {
    assert.equal(id, 'sync-waitlist'); assert.equal(options.timeout, 3000); assert.equal(options.headers, req.headers);
    if (result instanceof Error) throw result;
    return result;
  } });
  assert.equal((await limit(req)).allowed, true);
  result = { rateLimited: true }; assert.equal((await limit(req)).status, 429);
  result = { rateLimited: false, error: 'not-found' }; assert.equal((await limit(req)).status, 503);
  result = new Error('unavailable'); assert.equal((await limit(req)).status, 503);
  delete req.headers['x-real-ip']; assert.equal((await limit(req)).status, 503);
});
