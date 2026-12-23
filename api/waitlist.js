export function validateEntry(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { name, method, contact, website } = body;
  if (typeof name !== 'string' || typeof contact !== 'string' || (method !== 'email' && method !== 'phone')) return null;
  const cleanName = name.trim();
  if (!cleanName || cleanName.length > 100 || /[\x00-\x1f]/.test(cleanName)) return null;
  if (website) return null;
  if (contact.length > 254) return null;
  const cleanContact = method === 'email' ? contact.trim().toLowerCase() : contact.replace(/[\s().-]/g, '');
  if (method === 'email' ? !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanContact) : !/^\+[1-9]\d{6,14}$/.test(cleanContact)) return null;
  return { name: cleanName, method, contact: cleanContact, source: 'sync-landing', consent: 'Sync launch updates', consentVersion: '1' };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed.' }); }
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
  if (!entry) return res.status(400).json({ error: 'Please enter your name and a valid email or phone number with country code.' });
  const endpoint = process.env.WAITLIST_WEBHOOK_URL;
  const secret = process.env.WAITLIST_WEBHOOK_SECRET;
  if (!endpoint || !secret) return res.status(503).json({ error: 'The waitlist is opening soon. Please check back shortly.' });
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
}
