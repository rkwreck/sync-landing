// Provider checks are best-effort evidence of deliverability/line activity,
// not proof of ownership. Disabled until explicitly configured with credentials.
const unavailable = () => ({ ok: false, status: 503, error: 'Contact checking is temporarily unavailable. Please try again shortly.' });
const unconfirmed = () => ({ ok: false, status: 422, error: 'We couldn’t confirm this contact. Please check it or try another email or phone number.' });

export async function checkContactExistence(entry, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  try {
    if (entry.method === 'email') {
      const provider = env.WAITLIST_EMAIL_PROVIDER || (env.WAITLIST_EXISTENCE_CHECKS === 'required' ? 'zerobounce' : 'off');
      if (provider === 'off') return { ok: true, checked: false };
      if (provider === 'ipqualityscore') {
        if (!env.IPQS_API_KEY) return unavailable();
        const response = await fetchImpl('https://www.ipqualityscore.com/api/json/email/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'ipqs-key': env.IPQS_API_KEY },
          body: JSON.stringify({ email: entry.contact, timeout: 7, fast: false, abuse_strictness: 0 }),
          signal: AbortSignal.timeout(9000), redirect: 'error'
        });
        if (!response.ok) return unavailable();
        const data = await response.json();
        if (data.success !== true) return unavailable();
        if (data.timed_out === true || data.suspect === true || data.catch_all === true) return unconfirmed();
        if (data.disposable === true) return { ok: false, status: 422, error: 'Please use a permanent email address instead of a temporary email service.' };
        if (data.valid === true && (data.smtp_score === 3 || data.overall_score === 4)) return { ok: true, checked: true };
        if (data.valid === false && (data.smtp_score === -1 || data.overall_score === 0)) return { ok: false, status: 422, error: 'This email address could not receive mail according to our validation provider. Please check it.' };
        return unconfirmed();
      }
      if (provider !== 'zerobounce') return unavailable();
      if (!env.ZEROBOUNCE_API_KEY) return unavailable();
      const response = await fetchImpl('https://api.zerobounce.net/v2/validate', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ api_key: env.ZEROBOUNCE_API_KEY, email: entry.contact, timeout: '6' }),
        signal: AbortSignal.timeout(8000), redirect: 'error'
      });
      if (!response.ok) return unavailable();
      const data = await response.json();
      if (data.error || !data.status) return unavailable();
      if (data.status === 'valid') return { ok: true, checked: true };
      if (data.status === 'invalid') return { ok: false, status: 422, error: 'This email address could not receive mail according to our validation provider. Please check it.' };
      // Catch-all, unknown, and risk classifications are not proof of nonexistence.
      return unconfirmed();
    }
    if (env.WAITLIST_EXISTENCE_CHECKS !== 'required') return { ok: true, checked: false };
    if (entry.method !== 'phone' || !env.TWILIO_API_KEY || !env.TWILIO_API_SECRET) return unavailable();
    const url = new URL('https://lookups.twilio.com/v2/PhoneNumbers/' + encodeURIComponent(entry.contact));
    url.searchParams.set('Fields', 'line_status');
    const credentials = Buffer.from(env.TWILIO_API_KEY + ':' + env.TWILIO_API_SECRET).toString('base64');
    const response = await fetchImpl(url, {
      headers: { Authorization: 'Basic ' + credentials }, signal: AbortSignal.timeout(8000), redirect: 'error'
    });
    if (!response.ok) return unavailable();
    const data = await response.json();
    if (data.valid === false) return { ok: false, status: 422, error: 'This phone number appears invalid. Please check the number and country code.' };
    const line = data.line_status;
    if (!line || line.error_code != null) return unconfirmed();
    const status = typeof line.status === 'string' ? line.status.toLowerCase() : '';
    // Unreachable can still be a valid, assigned number (e.g. a switched-off phone).
    if (data.valid === true && ['active', 'reachable', 'unreachable'].includes(status)) return { ok: true, checked: true };
    if (status === 'inactive') return { ok: false, status: 422, error: 'This phone number appears inactive or unassigned. Please check it.' };
    return unconfirmed();
  } catch {
    // Never return provider responses, keys, or contact data in diagnostics.
    return unavailable();
  }
}
