import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadKnownSecrets } from './frontend-security.mjs';

// Never print matched content, environment values, or Git object contents.
const args = Object.fromEntries(process.argv.slice(2).map(arg => {
  const split = arg.indexOf('='); return [arg.slice(0, split), arg.slice(split + 1)];
}));
const secrets = await loadKnownSecrets(args['--secrets-from'] || process.cwd());
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
const paths = git('ls-files', '-z').split('\0').filter(Boolean);
const findings = [];
const patterns = [
  ['GitHub token', /\b(?:github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{20,})\b/],
  ['provider credential', /\b(?:sk_(?:live|test)_[A-Za-z0-9]{16,}|AKIA[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{30,})\b/],
  ['private key contents', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n]{40,}/]
];
function inspect(label, content) {
  for (const [kind, pattern] of patterns) if (pattern.test(content)) findings.push({ location: label, kind });
  for (const value of secrets) {
    if ([value, encodeURIComponent(value), Buffer.from(value).toString('base64')].some(variant => content.includes(variant))) {
      findings.push({ location: label, kind: 'known private value' }); break;
    }
  }
}
const privatePath = path => path.split('/').some(part => /^(?:\.env(?:\..*)?|\.vercel|node_modules|dist)$/.test(part) && part !== '.env.example');
for (const path of paths) {
  if (privatePath(path)) findings.push({ location: path, kind: 'private or generated path tracked' });
  inspect(path, await readFile(path, 'utf8'));
}
const commits = git('rev-list', '--all').trim().split('\n').filter(Boolean);
for (const commit of commits) {
  for (const path of git('ls-tree', '-rz', '--name-only', commit).split('\0').filter(Boolean)) {
    if (privatePath(path)) findings.push({ location: commit + ':' + path, kind: 'private or generated path in history' });
  }
}
const objects = git('rev-list', '--objects', '--all').trim().split('\n').filter(Boolean);
let blobs = 0;
for (const object of objects) {
  const sha = object.split(' ')[0];
  if (git('cat-file', '-t', sha).trim() !== 'blob') continue;
  blobs++;
  inspect('git-blob:' + sha, git('cat-file', 'blob', sha));
}
const report = { generatedAt: new Date().toISOString(), passed: findings.length === 0, trackedFiles: paths.length, commitsScanned: commits.length, historyBlobsScanned: blobs, knownPrivateValuesChecked: secrets.length, findings,
  limitations: 'Scans reachable history and current tracked files for known secret values, encoded variants, credential patterns, and private paths. Not proof against unknown credentials or compromised accounts.' };
if (args['--output']) await writeFile(resolve(args['--output']), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
if (!report.passed) process.exitCode = 1;
