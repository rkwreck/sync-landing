import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasValidEmailSyntax, isDisposableDomain, createEmailDomainChecker } from '../lib/email-validation.js';

test('validator accepts common permanent addresses and rejects malformed syntax', () => {
  for (const email of ['alex+sync@example.com', 'first.last@company.co.uk', 'team@bücher.de']) assert.equal(hasValidEmailSyntax(email), true, email);
  for (const email of ['alex..taylor@example.com', '.alex@example.com', 'alex@example..com', 'alex@-example.com', 'Name <alex@example.com>', 'alex@localhost', null]) assert.equal(hasValidEmailSyntax(email), false, String(email));
});

test('blocklist covers temporary services and subdomains without blocking unrelated domains', async () => {
  for (const domain of ['mailinator.com', '10minutemail.com', 'inbox.mailinator.com', 'MAILINATOR.COM']) assert.equal(isDisposableDomain(domain), true);
  for (const domain of ['gmail.com', 'outlook.com', 'proton.me', 'icloud.com', 'mailinator.com.example.org', 'not-mailinator.example.org']) assert.equal(isDisposableDomain(domain), false);
  let queries = 0;
  const check = createEmailDomainChecker({ resolveMx: async () => { queries++; return []; } });
  assert.equal((await check('a@mailinator.com')).status, 422);
  assert.equal((await check('a..b@gmail.com')).status, 400);
  assert.equal(queries, 0);
});

test('DNS requires real MX entries, respects null MX, and normalizes international domains', async () => {
  for (const records of [[], [{ priority: 0, exchange: '' }], [{ priority: 0, exchange: '.' }]]) {
    const check = createEmailDomainChecker({ resolveMx: async () => records });
    assert.equal((await check('alex@example.com')).status, 422);
  }
  let requestedDomain;
  const check = createEmailDomainChecker({ resolveMx: async domain => { requestedDomain = domain; return [{ priority: 10, exchange: 'mx.example.net' }]; } });
  assert.deepEqual(await check('team@bücher.de'), { ok: true });
  assert.equal(requestedDomain, 'xn--bcher-kva.de');
});

test('DNS distinguishes nonexistent domains from temporary failures and timeouts', async () => {
  for (const code of ['ENODATA', 'ENOTFOUND', 'ESERVFAIL', 'ETIMEOUT', 'ECONNREFUSED']) {
    const check = createEmailDomainChecker({ resolveMx: async () => { throw Object.assign(new Error('private resolver diagnostic'), { code }); } });
    const result = await check('alex@example.com');
    assert.equal(result.status, ['ENODATA', 'ENOTFOUND'].includes(code) ? 422 : 503);
    assert.equal(result.error.includes('private'), false);
  }
  const timeoutCheck = createEmailDomainChecker({ resolveMx: () => new Promise(() => {}), timeoutMs: 5 });
  assert.equal((await timeoutCheck('alex@example.com')).status, 503);
});

test('bounded DNS cache expires positive answers and does not cache transient failures', async () => {
  let time = 0;
  let count = 0;
  const check = createEmailDomainChecker({ now: () => time, resolveMx: async () => { count++; if (count === 1) throw Object.assign(new Error('timeout'), { code: 'ETIMEOUT' }); return [{ priority: 10, exchange: 'mx.example.net' }]; } });
  assert.equal((await check('alex@example.com')).status, 503);
  assert.equal((await check('alex@example.com')).ok, true);
  assert.equal((await check('other@example.com')).ok, true);
  assert.equal(count, 2);
  time = 300001;
  assert.equal((await check('alex@example.com')).ok, true);
  assert.equal(count, 3);
});
