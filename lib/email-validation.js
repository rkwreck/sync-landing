import isEmail from 'validator/lib/isEmail.js';
import { readFileSync } from 'node:fs';
import { resolveMx as queryMx } from 'node:dns/promises';
import { domainToASCII } from 'node:url';

const blockedDomains = new Set(readFileSync(new URL('../data/disposable_email_blocklist.conf', import.meta.url), 'utf8')
  .split(/\r?\n/).map(line => line.trim().toLowerCase()).filter(line => line && !line.startsWith('#')));

export function hasValidEmailSyntax(email) {
  return typeof email === 'string' && isEmail(email, {
    allow_display_name: false, require_tld: true, allow_ip_domain: false,
    allow_utf8_local_part: true, ignore_max_length: false
  });
}

export function isDisposableDomain(domain) {
  const labels = domainToASCII(domain).toLowerCase().split('.');
  // Include subdomains of blocked providers; do not use substring matching.
  for (let index = 0; index < labels.length - 1; index++) {
    if (blockedDomains.has(labels.slice(index).join('.'))) return true;
  }
  return false;
}

export function createEmailDomainChecker({ resolveMx = queryMx, timeoutMs = 3000, now = Date.now } = {}) {
  // Per-process, bounded cache. Positive DNS answers get a short TTL; transient
  // resolver failures are never cached as an invalid email domain.
  const cache = new Map();
  return async function checkEmailDomain(email) {
    if (!hasValidEmailSyntax(email)) return { ok: false, status: 400, error: 'Please enter a valid email address.' };
    const domain = domainToASCII(email.slice(email.lastIndexOf('@') + 1)).toLowerCase();
    if (isDisposableDomain(domain)) return { ok: false, status: 422, error: 'Please use a permanent email address instead of a temporary email service.' };
    const cached = cache.get(domain);
    if (cached && cached.expiresAt > now()) return cached.result;
    let timer;
    try {
      const records = await Promise.race([
        resolveMx(domain),
        new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('DNS timeout'), { code: 'ETIMEOUT' })), timeoutMs); })
      ]);
      // RFC 7505 null MX: a domain explicitly announces it does not accept mail.
      const hasMailServer = Array.isArray(records) && records.some(record => typeof record.exchange === 'string' && record.exchange !== '.' && record.exchange.trim() !== '');
      const result = hasMailServer ? { ok: true } : { ok: false, status: 422, error: 'This email domain has no mail servers. Please check the address.' };
      if (cache.size >= 500) cache.delete(cache.keys().next().value);
      cache.set(domain, { result, expiresAt: now() + (result.ok ? 300000 : 30000) });
      return result;
    } catch (error) {
      if (['ENOTFOUND', 'ENODATA'].includes(error.code)) return { ok: false, status: 422, error: 'This email domain has no mail servers. Please check the address.' };
      return { ok: false, status: 503, error: 'We couldn’t check this email domain right now. Please try again shortly.' };
    } finally { clearTimeout(timer); }
  };
}

export const checkEmailDomain = createEmailDomainChecker();
