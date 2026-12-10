'use strict';

// Server-side sessions stored in MySQL (spec §7.3). Chosen over JWT so logout, password
// change and admin deactivation take effect at once: deleting the row kills the session.

const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const config = require('../config');
const { pool } = require('../db/pool');

// Idle timeout: a session unused for 30 minutes expires (limits the window for a
// forgotten logged-in browser or a stolen cookie).
const IDLE_MS = 30 * 60 * 1000;
// Absolute lifetime: even a constantly-used session dies after 8 hours, so a stolen
// cookie cannot be kept alive forever by replaying requests.
const ABSOLUTE_MS = 8 * 60 * 60 * 1000;

const COOKIE_NAME = 'kv.sid';

function createSessionMiddleware() {
  const store = new MySQLStore(
    {
      // The table is created by database/schema.sql, not at runtime.
      createDatabaseTable: false,
      // Periodically purge expired rows (off under Jest: the timer would keep tests running).
      clearExpired: config.env !== 'test',
      // The pool is shared with the rest of the app; closing the store must not close it.
      endConnectionOnClose: false,
      // Server-side expiry matches the cookie: the store refuses rows idle for > 30 min
      // even if a client keeps sending an old cookie.
      expiration: IDLE_MS,
    },
    pool
  );

  return session({
    name: COOKIE_NAME,
    // Signs the cookie (HMAC) so a client cannot forge or tamper with a session id.
    secret: config.sessionSecret,
    store,
    // Only write the session back when it changed: avoids races that resurrect destroyed data.
    resave: false,
    // No session row or cookie until we actually store something (CSRF token, login):
    // anonymous traffic cannot fill the sessions table.
    saveUninitialized: false,
    // Rolling: every request pushes the 30-minute idle deadline forward.
    rolling: true,
    // req.session = null deletes the server row instead of leaving a stale one.
    unset: 'destroy',
    cookie: {
      // HttpOnly: JavaScript (and therefore an XSS payload) cannot read the session id.
      httpOnly: true,
      // Secure: the cookie is only ever sent over HTTPS, never in clear text.
      secure: true,
      // Strict: the browser never attaches it to cross-site requests (CSRF second layer).
      sameSite: 'strict',
      path: '/',
      maxAge: IDLE_MS,
    },
  });
}

/** Stamps the session's start time; call whenever a session first stores data. */
function markSessionStart(req) {
  if (typeof req.session.createdAt !== 'number') req.session.createdAt = Date.now();
}

/**
 * Enforces the 8-hour absolute lifetime. An expired session is regenerated: the old row is
 * deleted from the store and the request continues as a fresh, anonymous session.
 */
function enforceAbsoluteLifetime(req, res, next) {
  const s = req.session;
  if (!s) return next();
  const hasData = Object.keys(s).some((k) => k !== 'cookie');
  // Brand-new empty session: nothing to expire.
  if (!hasData) return next();
  // Fail closed: a session holding data but no valid start time is treated as expired.
  if (typeof s.createdAt === 'number' && Date.now() - s.createdAt <= ABSOLUTE_MS) return next();
  return s.regenerate((err) => next(err));
}

module.exports = {
  createSessionMiddleware,
  enforceAbsoluteLifetime,
  markSessionStart,
  COOKIE_NAME,
  IDLE_MS,
  ABSOLUTE_MS,
};
