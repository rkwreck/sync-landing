import { isIP } from 'node:net';
import { checkRateLimit } from '@vercel/firewall';

export const ATTEMPT_LIMIT = 5;
export const WINDOW_MS = 60_000;
export const FIREWALL_RULE_ID = 'sync-waitlist';

// Local single-process limiter. Never trust browser-supplied forwarding headers.
export function createLocalRateLimiter({ now = Date.now, maxBuckets = 10_000 } = {}) {
  const buckets = new Map();
  return req => {
    const time = now();
    for (const [key, attempts] of buckets) {
      const active = attempts.filter(at => at > time - WINDOW_MS);
      if (active.length) buckets.set(key, active); else buckets.delete(key);
    }
    const address = req.socket?.remoteAddress || 'unknown';
    const key = address.startsWith('::ffff:') ? address.slice(7) : address;
    const attempts = buckets.get(key) || [];
    if (attempts.length >= ATTEMPT_LIMIT) {
      return { allowed: false, status: 429, retryAfter: Math.max(1, Math.ceil((attempts[0] + WINDOW_MS - time) / 1000)) };
    }
    // Reject rather than evict an active bucket and reset its allowance.
    if (!buckets.has(key) && buckets.size >= maxBuckets) return { allowed: false, status: 503, retryAfter: 60 };
    attempts.push(time);
    buckets.set(key, attempts);
    return { allowed: true };
  };
}

export function createRateLimiter({ env = process.env, firewallCheck = checkRateLimit, localLimiter = createLocalRateLimiter() } = {}) {
  return async req => {
    if (env.VERCEL !== '1') return localLimiter(req);
    // Vercel overwrites x-real-ip at its edge. Local requests never trust it.
    const ip = req.headers['x-real-ip'];
    if (env.NODE_ENV !== 'production' || typeof ip !== 'string' || !isIP(ip)) return { allowed: false, status: 503, retryAfter: 60 };
    try {
      const result = await firewallCheck(FIREWALL_RULE_ID, { headers: req.headers, timeout: 3000 });
      // SDK reports a missing rule as allowed + error. Fail closed explicitly.
      if (result.error === 'not-found') return { allowed: false, status: 503, retryAfter: 60 };
      if (result.error || result.rateLimited) return { allowed: false, status: 429, retryAfter: 60 };
      if (result.rateLimited !== false) return { allowed: false, status: 503, retryAfter: 60 };
      return { allowed: true };
    } catch { return { allowed: false, status: 503, retryAfter: 60 }; }
  };
}
