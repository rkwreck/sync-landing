import { writeFile, mkdir } from 'node:fs/promises';
import { domainToASCII } from 'node:url';

const revision = process.argv[2];
if (!/^[a-f0-9]{40}$/.test(revision || '')) throw new Error('Pass a reviewed 40-character upstream commit SHA.');
const repository = 'disposable-email-domains/disposable-email-domains';
const base = `https://raw.githubusercontent.com/${repository}/${revision}/`;
const responses = await Promise.all(['disposable_email_blocklist.conf', 'LICENSE.txt'].map(async file => {
  const response = await fetch(base + file, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error('Could not download ' + file);
  return response.text();
}));
const domains = [...new Set(responses[0].split(/\r?\n/).map(line => domainToASCII(line.trim().toLowerCase())).filter(Boolean))].sort();
if (domains.length < 1000 || domains.some(domain => !/^[a-z0-9.-]+\.[a-z0-9-]+$/.test(domain))) throw new Error('Unexpected upstream list; existing snapshot was not replaced.');
if (['gmail.com', 'outlook.com', 'icloud.com', 'proton.me'].some(domain => domains.includes(domain))) throw new Error('Upstream list unexpectedly blocks a major permanent provider. Review before updating.');
await mkdir('data', { recursive: true });
await writeFile('data/disposable_email_blocklist.conf', domains.join('\n') + '\n');
await writeFile('data/disposable-email-domains.LICENSE.txt', responses[1]);
await writeFile('data/disposable-email-domains.source.json', JSON.stringify({ repository: 'https://github.com/' + repository, revision, domains: domains.length, fetchedAt: new Date().toISOString(), license: 'CC0-1.0' }, null, 2) + '\n');
console.log(`Updated disposable-domain snapshot: ${domains.length} domains at ${revision}`);
