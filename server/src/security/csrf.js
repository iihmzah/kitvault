'use strict';

// CSRF protection with the synchronizer-token pattern (spec §7.6).
// A random token lives in the server-side session; the SPA fetches it from
// GET /api/csrf-token and sends it back in the X-CSRF-Token header. A malicious site can
// make the browser SEND a request with our cookie, but it cannot READ our responses
// (same-origin policy), so it can never learn the token to put in the header.

const crypto = require('crypto');
const { logEvent } = require('./logger');
const { markSessionStart } = require('../middleware/session');

// Methods that only read data are exempt; everything that changes state is checked.
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Returns this session's token, creating it (32 random bytes = 256 bits) on first use. */
function getCsrfToken(req) {
  if (typeof req.session.csrfToken !== 'string') {
    markSessionStart(req);
    // crypto.randomBytes is a CSPRNG: the token cannot be predicted from earlier ones.
    req.session.csrfToken = crypto.randomBytes(32).toString('base64url');
  }
  return req.session.csrfToken;
}

/** Constant-time comparison so response timing does not reveal how many characters matched. */
function tokensMatch(expected, sent) {
  if (typeof expected !== 'string' || typeof sent !== 'string') return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(sent, 'utf8');
  // timingSafeEqual requires equal lengths; length alone leaks nothing (all tokens are 43 chars).
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** GET /api/csrf-token */
function csrfTokenRoute(req, res) {
  // Never cache the token in the browser or a proxy.
  res.set('Cache-Control', 'no-store');
  res.json({ csrfToken: getCsrfToken(req) });
}

/** Rejects state-changing requests without the session's token: 403 + CSRF_REJECTED log. */
async function csrfProtect(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  const sent = req.get('x-csrf-token');
  if (tokensMatch(req.session && req.session.csrfToken, sent)) return next();

  // Logged as a possible attack; the token values themselves are never written.
  await logEvent({
    type: 'CSRF_REJECTED',
    severity: 'warning',
    req,
    details: { method: req.method, path: req.originalUrl.split('?')[0], reason: sent ? 'mismatch' : 'missing' },
  });
  return res.status(403).json({ error: 'Invalid CSRF token' });
}

module.exports = { csrfProtect, csrfTokenRoute, getCsrfToken, tokensMatch };
