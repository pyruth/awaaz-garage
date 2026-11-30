'use strict';

/**
 * Protection for a public link. No packages, so it starts with no keys.
 *
 *  - Security headers on every response: the page cannot be framed by another
 *    site, runs only its own scripts, and may use only its own microphone.
 *  - Rate limits per visitor and for the whole server, so a script cannot
 *    flood calls, push real callers out, or run up an AI model bill.
 *  - POSTs must be JSON, which plain cross-site forms cannot send.
 */

const HEADERS = {
  'content-security-policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "media-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'microphone=(self), camera=(), geolocation=(), payment=(), usb=()',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
};

function applyHeaders(res) {
  for (const [name, value] of Object.entries(HEADERS)) res.setHeader(name, value);
  // Only sent over HTTPS (the live link); harmless and ignored on localhost.
  res.setHeader('strict-transport-security', 'max-age=31536000');
}

/**
 * The visitor's address. Behind a hosting proxy (TRUST_PROXY=1) the real
 * address is in x-forwarded-for; otherwise that header is ignored, because
 * anyone can set it.
 */
function clientIp(req) {
  if (process.env.TRUST_PROXY === '1') {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (forwarded) return forwarded.slice(0, 64);
  }
  return req.socket.remoteAddress || 'unknown';
}

/** Fixed-window counter: at most `limit` hits per key in each `windowMs`. */
function makeLimiter({ limit, windowMs, maxKeys = 10000 }) {
  const hits = new Map();
  return function allow(key, now = Date.now()) {
    let entry = hits.get(key);
    if (!entry || now - entry.start >= windowMs) {
      if (!entry && hits.size >= maxKeys) {
        // Forget old windows first; if still full, refuse rather than grow without limit.
        for (const [k, e] of hits) if (now - e.start >= windowMs) hits.delete(k);
        if (hits.size >= maxKeys) return false;
      }
      entry = { start: now, count: 0 };
      hits.set(key, entry);
    }
    entry.count += 1;
    return entry.count <= limit;
  };
}

const num = (name, fallback) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

// Generous for people, tight for scripts. A full call is about 6 to 10 turns.
const limits = {
  callsPerVisitor: makeLimiter({ limit: num('RATE_CALLS_PER_10MIN', 20), windowMs: 10 * 60 * 1000 }),
  turnsPerVisitor: makeLimiter({ limit: num('RATE_TURNS_PER_MIN', 60), windowMs: 60 * 1000 }),
  callsOverall: makeLimiter({ limit: 120, windowMs: 60 * 1000 }),
  turnsOverall: makeLimiter({ limit: 600, windowMs: 60 * 1000 }),
};

/** Returns null when allowed, or a message to send with HTTP 429. */
function checkRate(kind, req) {
  const ip = clientIp(req);
  if (kind === 'start') {
    if (!limits.callsOverall('all')) return 'The line is busy. Please try again in a minute.';
    if (!limits.callsPerVisitor(ip)) return 'Too many calls from your connection. Please wait a few minutes.';
  } else {
    if (!limits.turnsOverall('all')) return 'The line is busy. Please try again in a minute.';
    if (!limits.turnsPerVisitor(ip)) return 'You are sending too fast. Please wait a moment.';
  }
  return null;
}

/** Plain HTML forms cannot send JSON, so this blocks cross-site form posts. */
const isJson = (req) => /^application\/json\b/i.test(String(req.headers['content-type'] || ''));

module.exports = { applyHeaders, checkRate, isJson, clientIp, makeLimiter };
