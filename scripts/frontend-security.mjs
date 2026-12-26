import { readdir, readFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';

const patterns = [
  ['GitHub token', /\b(?:github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{20,})\b/],
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['provider credential', /\b(?:sk_(?:live|test)_[A-Za-z0-9]{16,}|AKIA[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{30,})\b/],
  ['server environment access', /\b(?:process\.env|import\.meta\.env)\b/],
  ['server-only credential reference', /\b(?:WAITLIST_WEBHOOK_SECRET|WAITLIST_WEBHOOK_URL|IPQS_API_KEY|ZEROBOUNCE_API_KEY|TWILIO_API_KEY|TWILIO_API_SECRET)\b/]
];

export function sensitiveValues(env = {}) {
  return Object.entries(env).filter(([key, value]) => /SECRET|TOKEN|API_KEY|WEBHOOK_URL/.test(key) && typeof value === 'string' && value.length >= 12).map(([, value]) => value);
}

export async function loadKnownSecrets(project = process.cwd()) {
  const values = { ...process.env };
  try {
    const text = await readFile(resolve(project, '.env'), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
      if (match) values[match[1]] = match[2].trim().replace(/^(['"])(.*)\1$/, '$2');
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  return sensitiveValues(values);
}

export function inspectPublicContent(name, content, secrets = []) {
  const findings = [];
  const parts = name.replaceAll('\\', '/').split('/');
  if (parts.some(part => part.startsWith('.') || ['api', 'lib', 'scripts', 'node_modules'].includes(part))) findings.push('private or server-only path');
  const source = Buffer.isBuffer(content) ? content.toString('utf8') : String(content);
  for (const [kind, expression] of patterns) if (expression.test(source)) findings.push(kind);
  for (const value of secrets) {
    const variants = new Set([value, encodeURIComponent(value), Buffer.from(value).toString('base64')]);
    if ([...variants].some(variant => source.includes(variant))) findings.push('known private value');
  }
  return [...new Set(findings)];
}

export async function scanFrontend(directory, secrets = []) {
  const root = resolve(directory);
  const files = [];
  const findings = [];
  async function visit(current) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = resolve(current, entry.name);
      const name = relative(root, path).replaceAll('\\', '/');
      if (entry.isSymbolicLink()) { findings.push({ file: name, checks: ['symlink in public output'] }); continue; }
      if (entry.isDirectory()) { await visit(path); continue; }
      const bytes = await readFile(path);
      const checks = inspectPublicContent(name, bytes, secrets);
      if (checks.length) findings.push({ file: name, checks });
      files.push({ file: name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
  }
  await visit(root);
  return { directory, scannedFiles: files.length, findings, files };
}

export async function assertSafeFrontend(directory, secrets = []) {
  const result = await scanFrontend(directory, secrets);
  if (result.findings.length) throw new Error('Frontend security check failed: ' + result.findings.map(item => item.file + ' (' + item.checks.join(', ') + ')').join('; '));
  return result;
}
