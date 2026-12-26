import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectPublicContent, assertSafeFrontend } from '../scripts/frontend-security.mjs';

test('public-output checks catch secrets and encoded copies without printing values', () => {
  const fakeSecret = 'fixture-secret-only-for-security-testing';
  for (const value of [fakeSecret, encodeURIComponent(fakeSecret), Buffer.from(fakeSecret).toString('base64')]) {
    assert.ok(inspectPublicContent('app.js.map', value, [fakeSecret]).includes('known private value'));
  }
  assert.ok(inspectPublicContent('.env', 'ordinary text').includes('private or server-only path'));
  assert.ok(inspectPublicContent('api/handler.js', 'ordinary text').includes('private or server-only path'));
  assert.ok(inspectPublicContent('app.js', 'process.env.IPQS_API_KEY').includes('server environment access'));
  assert.ok(inspectPublicContent('app.js', '-----BEGIN PRIVATE KEY-----').includes('private key'));
  assert.deepEqual(inspectPublicContent('app.js', "fetch('/api/waitlist')"), []);
});

test('build guard fails for source maps containing a private value or public symlinks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sync-public-audit-'));
  try {
    await mkdir(join(root, 'assets'));
    await writeFile(join(root, 'assets', 'app.js'), 'console.log("public");');
    await assert.doesNotReject(assertSafeFrontend(root));
    const fakeSecret = 'security-test-fixture-value-only';
    await writeFile(join(root, 'assets', 'app.js.map'), JSON.stringify({ sourcesContent: [fakeSecret] }));
    await assert.rejects(assertSafeFrontend(root, [fakeSecret]), error => !error.message.includes(fakeSecret) && error.message.includes('known private value'));
    await rm(join(root, 'assets', 'app.js.map'));
    await symlink(join(root, 'assets', 'app.js'), join(root, 'linked.js'));
    await assert.rejects(assertSafeFrontend(root), /symlink/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
