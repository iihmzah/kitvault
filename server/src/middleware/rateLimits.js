'use strict';

// Rate limiting (spec §7.7): slows brute-force, credential stuffing and request floods.
// Counters live in memory (one server process); a multi-server deployment would need a
// shared store such as Redis - noted as a limitation in the report.

const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { logEvent } = require('../security/logger');
const config = require('../config');

const MIN = 60 * 1000;

function makeLimiter(name, windowMs, limit, keyGenerator, extra = {}) {
  return rateLimit({
    windowMs,
    limit,
    ...extra,
    // Standard RateLimit-* headers tell well-behaved clients when to retry; the old
    // X-RateLimit-* headers are dropped to avoid duplicate, non-standard output.
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    ...(keyGenerator ? { keyGenerator } : {}),
    handler: async (req, res) => {
      // Logged so the admin sees attacks in progress and the detector can correlate them.
      await logEvent({
        type: 'RATE_LIMITED',
        severity: 'warning',
        req,
        details: { limiter: name, path: req.originalUrl.split('?')[0], method: req.method },
      });
      res.status(429).json({ error: 'Too many requests, please try again later' });
    },
  });
}

// Login: 5 tries / 15 min per IP + email. Keying on the email too means one attacker
// cannot lock everyone behind a shared IP out, yet cannot hammer one account either.
// The email is lower-cased so "Victim@" and "victim@" share one counter.
// ipKeyGenerator groups an IPv6 /56 into one key, so rotating IPv6 addresses does not reset the count.
// Only FAILED attempts count (any response >= 400): guessing is what we limit. A real user
// logging in and out several times must not lock themselves out, but every wrong guess
// still uses up one of the 5 tries.
const loginLimiter = makeLimiter(
  'login',
  15 * MIN,
  5,
  (req) => {
    const email = req.body && typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    return `${ipKeyGenerator(req.ip)}|${email}`;
  },
  { skipSuccessfulRequests: true }
);

// Register: 5 accounts / hour / IP stops mass fake-account creation.
const registerLimiter = makeLimiter('register', 60 * MIN, 5);

// Global: 300 API requests / 15 min / IP caps floods and scraping (availability).
const globalLimiter = makeLimiter('global', 15 * MIN, config.globalRateLimit);

module.exports = { loginLimiter, registerLimiter, globalLimiter };
