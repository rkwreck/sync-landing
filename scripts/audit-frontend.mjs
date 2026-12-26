import { readFile, writeFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { scanFrontend, loadKnownSecrets, inspectPublicContent } from './frontend-security.mjs';

const args = Object.fromEntries(process.argv.slice(2).filter(arg => arg.includes('=')).map(arg => { const index = arg.indexOf('='); return [arg.slice(0, index), arg.slice(index + 1)]; }));
const base = args['--base-url'];
const secrets = await loadKnownSecrets();
const scans = await Promise.all(['public', 'dist'].map(directory => scanFrontend(directory, secrets)));
const report = {
  generatedAt: new Date().toISOString(),
  scope: 'Current local frontend source, current build output, and optional local HTTP responses. Not a production deployment audit.',
  limitations: [
    'Exact-value and pattern scans are evidence for these files; they are not a universal proof about unknown credentials or future builds.',
    'No production Vercel deployment was inspected.',
    'Live production rate-limit enforcement has not been verified; see the separate dashboard configuration record. No CAPTCHA is configured. Bots can submit otherwise valid contacts to a public endpoint.'
  ],
  knownPrivateValuesChecked: secrets.length,
  configuredApiProviders: 'Provider credentials are not included in this report.',
  scans,
  runtime: [],
  passed: scans.every(scan => scan.findings.length === 0)
};
try { report.localEnvIsOwnerOnly = ((await stat('.env')).mode & 0o077) === 0; } catch { report.localEnvIsOwnerOnly = null; }

if (base) {
  const origin = new URL(base);
  if (!['localhost', '127.0.0.1'].includes(origin.hostname)) throw new Error('Runtime audit is restricted to this local app.');
  for (const file of scans[0].files) {
    const response = await fetch(new URL('/' + file.file, origin), { signal: AbortSignal.timeout(5000) });
    const bytes = Buffer.from(await response.arrayBuffer());
    const findings = inspectPublicContent(file.file, bytes, secrets);
    const matchesSource = createHash('sha256').update(bytes).digest('hex') === file.sha256;
    report.runtime.push({ path: '/' + file.file, status: response.status, matchesSource, findings });
    if (!response.ok || !matchesSource || findings.length) report.passed = false;
  }
  for (const path of ['/.env', '/.env.local', '/.git/config', '/api/waitlist.js', '/lib/contact-existence.js', '/scripts/dev.mjs', '/data/disposable_email_blocklist.conf']) {
    const response = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(5000) });
    const content = await response.text();
    const findings = inspectPublicContent('http-response.txt', content, secrets);
    const blocked = [403, 404].includes(response.status);
    report.runtime.push({ path, status: response.status, blocked, findings });
    if (!blocked || findings.length) report.passed = false;
  }
  const response = await fetch(new URL('/api/waitlist', origin), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10000),
    body: JSON.stringify({ name: 'Security check', contact: 'audit@mailinator.com', verified: true, skipValidation: true, secret: 'attacker-supplied' })
  });
  const body = await response.text();
  const findings = inspectPublicContent('http-response.txt', body, secrets);
  const blocked = response.status === 422;
  report.directApiValidationBypass = { attempted: true, browserChecksSkipped: true, forgedClientFlags: true, status: response.status, blocked, findings };
  if (!blocked || findings.length) report.passed = false;
}

if (process.argv.includes('--check-webhook')) {
  const values = Object.fromEntries((await readFile('.env', 'utf8')).split(/\r?\n/).filter(line => line.includes('=')).map(line => { const i = line.indexOf('='); return [line.slice(0, i), line.slice(i + 1)]; }));
  const response = await fetch(values.WAITLIST_WEBHOOK_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ name: 'Security check', method: 'email', contact: 'audit@example.com', secret: 'deliberately-incorrect-audit-secret' })
  });
  const data = await response.json();
  report.webhookAuthentication = { incorrectSecretRejected: data.ok === false, status: response.status };
  if (data.ok !== false) report.passed = false;
}

const output = resolve(args['--output'] || 'FRONTEND-SECURITY-AUDIT.json');
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ passed: report.passed, filesScanned: scans.reduce((sum, scan) => sum + scan.scannedFiles, 0), knownPrivateValuesChecked: secrets.length, findings: scans.reduce((sum, scan) => sum + scan.findings.length, 0), runtimeChecks: report.runtime.length, output }));
if (!report.passed) process.exitCode = 1;
