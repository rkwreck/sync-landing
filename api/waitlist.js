import { parseContact, INVALID_CONTACT_MESSAGE } from '../public/contact.js';
import { createRateLimiter } from '../lib/rate-limit.js';
import { checkContactExistence } from '../lib/contact-existence.js';
import { hasValidEmailSyntax, checkEmailDomain } from '../lib/email-validation.js';

export function validateEntry(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { name, method, contact, website } = body;
  if (typeof name !== 'string') return null;
  const cleanName = name.trim();
  if (!cleanName || cleanName.length > 100 || /[\x00-\x1f]/.test(cleanName)) return null;
  if (website) return null;
  const parsed = parseContact(contact);
  if (!parsed || (method !== undefined && method !== parsed.method)) return null;
  if (parsed.method === 'email' && !hasValidEmailSyntax(parsed.contact)) return null;
  return { name: cleanName, ...parsed, source: 'sync-landing', consent: 'Sync launch updates', consentVersion: '1' };
}

export function createWaitlistHandler({ domainChecker = checkEmailDomain, existenceChecker = checkContactExistence, rateLimiter = createRateLimiter() } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed.' }); }
    const limit = await rateLimiter(req);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfter));
      return res.status(limit.status).json({ error: INVALID_CONTACT_MESSAGE });
    }
    const type = req.headers['content-type'] || '';
    if (!type.startsWith('application/json')) return res.status(415).json({ error: 'Please send JSON.' });
    if (Number(req.headers['content-length']) > 4096) return res.status(413).json({ error: 'Request too large.' });
    // Browser requests must originate from this site. Non-browser clients have no Origin.
    const origin = req.headers.origin;
    if (origin) {
      try { if (new URL(origin).host !== req.headers.host) return res.status(403).json({ error: 'Request not allowed.' }); }
      catch { return res.status(403).json({ error: 'Request not allowed.' }); }
    }
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { return res.status(400).json({ error: 'Invalid request.' }); } }
    const entry = validateEntry(body);
    if (!entry) return res.status(400).json({ error: INVALID_CONTACT_MESSAGE });
    const endpoint = process.env.WAITLIST_WEBHOOK_URL;
    const secret = process.env.WAITLIST_WEBHOOK_SECRET;
    if (!endpoint || !secret) return res.status(503).json({ error: 'The waitlist is opening soon. Please check back shortly.' });
    if (entry.method === 'email') {
      const domainCheck = await domainChecker(entry.contact);
      if (!domainCheck.ok) return res.status(domainCheck.status).json({ error: INVALID_CONTACT_MESSAGE });
    }
    const verification = await existenceChecker(entry);
    if (!verification.ok) return res.status(verification.status).json({ error: INVALID_CONTACT_MESSAGE });
    try {
      if (new URL(endpoint).protocol !== 'https:') throw new Error('Invalid endpoint');
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...entry, secret }), signal: AbortSignal.timeout(20000), redirect: 'follow'
      });
      // Apps Script may return HTTP 200 for application errors. Require an explicit ack.
      const result = await response.json();
      if (!response.ok || result.ok !== true) throw new Error('Storage did not acknowledge entry');
      return res.status(200).json({ ok: true });
    } catch {
      // Never log personal data, webhook URLs, tokens, or upstream response bodies.
      return res.status(502).json({ error: 'We couldn’t save your spot just now. Please try again.' });
    }
  };
}

export default createWaitlistHandler();
