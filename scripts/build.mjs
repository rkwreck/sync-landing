import { cp, mkdir, rm } from 'node:fs/promises';
import { assertSafeFrontend, loadKnownSecrets } from './frontend-security.mjs';
const secrets = await loadKnownSecrets();
await assertSafeFrontend('public', secrets);
// Rebuild from a clean directory so stale private files cannot survive a build.
await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await cp('public', 'dist', { recursive: true });
const audited = await assertSafeFrontend('dist', secrets);
console.log(`Built Sync into dist/; frontend security scan passed for ${audited.scannedFiles} files.`);
