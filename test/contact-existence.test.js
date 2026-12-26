import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkContactExistence } from '../lib/contact-existence.js';

const email = { method: 'email', contact: 'alex@example.com' };
const phone = { method: 'phone', contact: '+12025550123' };
const env = { WAITLIST_EXISTENCE_CHECKS: 'required', ZEROBOUNCE_API_KEY: 'test-email-key', TWILIO_API_KEY: 'test-phone-key', TWILIO_API_SECRET: 'test-phone-secret' };
const mock = data => async () => ({ ok: true, json: async () => data });

test('provider checks stay off until enabled; required checks never bypass missing credentials', async () => {
  const fetchImpl = () => { throw new Error('No network call expected'); };
  assert.deepEqual(await checkContactExistence(email, { env: {}, fetchImpl }), { ok: true, checked: false });
  for (const entry of [email, phone]) {
    const result = await checkContactExistence(entry, { env: { WAITLIST_EXISTENCE_CHECKS: 'required' }, fetchImpl });
    assert.equal(result.ok, false); assert.equal(result.status, 503);
  }
});

test('email checks distinguish valid, invalid, and inconclusive without leaking credentials', async () => {
  let request;
  const valid = await checkContactExistence(email, { env, fetchImpl: async (url, options) => { request = { url, options }; return { ok: true, json: async () => ({ status: 'valid' }) }; } });
  assert.deepEqual(valid, { ok: true, checked: true });
  assert.equal(request.url.includes('test-email-key'), false);
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.body.get('email'), email.contact);
  assert.equal((await checkContactExistence(email, { env, fetchImpl: mock({ status: 'invalid' }) })).status, 422);
  for (const status of ['unknown', 'catch-all', 'spamtrap', 'do_not_mail']) {
    const result = await checkContactExistence(email, { env, fetchImpl: mock({ status }) });
    assert.equal(result.ok, false); assert.match(result.error, /couldn’t confirm/);
  }
  assert.equal((await checkContactExistence(email, { env, fetchImpl: mock({ error: 'Invalid API key' }) })).status, 503);
});

test('phone checks require line status instead of treating format validity as existence', async () => {
  for (const status of ['Active', 'Reachable', 'Unreachable']) {
    assert.equal((await checkContactExistence(phone, { env, fetchImpl: mock({ valid: true, line_status: { status, error_code: null } }) })).ok, true);
  }
  for (const data of [{ valid: true, line_status: null }, { valid: true, line_status: { status: 'Unknown' } }, { valid: true, line_status: { status: 'Active', error_code: 60600 } }]) {
    assert.equal((await checkContactExistence(phone, { env, fetchImpl: mock(data) })).ok, false);
  }
  assert.match((await checkContactExistence(phone, { env, fetchImpl: mock({ valid: true, line_status: { status: 'Inactive' } }) })).error, /inactive or unassigned/);
  assert.equal((await checkContactExistence(phone, { env, fetchImpl: mock({ valid: false }) })).status, 422);
});

test('outages never silently pass required checks or disclose upstream errors', async () => {
  const result = await checkContactExistence(email, { env, fetchImpl: async () => { throw new Error('sensitive upstream details'); } });
  assert.equal(result.status, 503); assert.equal(result.ok, false); assert.equal(result.error.includes('sensitive'), false);
});

test('IPQualityScore uses private POST authentication and requires mailbox evidence', async () => {
  const ipqsEnv = { WAITLIST_EMAIL_PROVIDER: 'ipqualityscore', IPQS_API_KEY: 'test-ipqs-key' };
  let request;
  const result = await checkContactExistence(email, { env: ipqsEnv, fetchImpl: async (url, options) => { request = { url, options }; return { ok: true, json: async () => ({ success: true, valid: true, smtp_score: 3, overall_score: 4, catch_all: false, suspect: false, timed_out: false }) }; } });
  assert.deepEqual(result, { ok: true, checked: true });
  assert.equal(request.url, 'https://www.ipqualityscore.com/api/json/email/');
  assert.equal(request.options.headers['ipqs-key'], 'test-ipqs-key');
  assert.equal(JSON.parse(request.options.body).email, email.contact);
  for (const data of [
    { success: true, valid: true, smtp_score: 2, catch_all: true },
    { success: true, valid: false, smtp_score: -1, timed_out: true },
    { success: true, valid: true, smtp_score: 3, suspect: true },
    { success: true, valid: true },
  ]) assert.match((await checkContactExistence(email, { env: ipqsEnv, fetchImpl: mock(data) })).error, /couldn’t confirm/);
  assert.match((await checkContactExistence(email, { env: ipqsEnv, fetchImpl: mock({ success: true, valid: false, smtp_score: -1 }) })).error, /could not receive/);
  assert.equal((await checkContactExistence(email, { env: ipqsEnv, fetchImpl: mock({ success: false, message: 'insufficient credits' }) })).status, 503);
  assert.equal((await checkContactExistence(email, { env: { WAITLIST_EMAIL_PROVIDER: 'ipqualityscore' }, fetchImpl: mock({}) })).status, 503);
  // Enabling the email provider does not silently enable paid phone lookups.
  assert.deepEqual(await checkContactExistence(phone, { env: ipqsEnv, fetchImpl: () => { throw new Error('unexpected phone lookup'); } }), { ok: true, checked: false });
});
