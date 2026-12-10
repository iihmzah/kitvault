'use strict';

// Access control (spec §7.1): the server, not the React UI, decides who may do what.

const { pool } = require('../db/pool');
const { logEvent } = require('../security/logger');

/**
 * Requires a logged-in, ACTIVE user. The user row is re-read on every request (not cached
 * in the session) so an admin deactivation takes effect immediately, not at next login.
 */
async function requireAuth(req, res, next) {
  try {
    const userId = req.session && req.session.userId;
    if (!userId) return res.status(401).json({ error: 'Authentication required' });

    const [rows] = await pool.execute('SELECT id, email, role, is_active FROM users WHERE id = ?', [userId]);
    const user = rows[0];
    if (!user || !user.is_active) {
      // Deactivated or deleted: kill the server-side session so the old cookie is useless.
      return req.session.destroy(() => {
        res.clearCookie('kv.sid', { path: '/' });
        res.status(401).json({ error: 'Authentication required' });
      });
    }
    // Only the fields handlers need: no password hash travels further down the chain.
    req.user = { id: user.id, email: user.email, role: user.role };
    return next();
  } catch (err) {
    return next(err);
  }
}

/** Requires req.user.role === role (use after requireAuth). Denials are logged for the detector. */
function requireRole(role) {
  return async function roleGuard(req, res, next) {
    if (req.user && req.user.role === role) return next();
    // Logged so repeated probing of admin routes by a normal user can be detected (rule 4).
    await logEvent({
      type: 'ACCESS_DENIED',
      severity: 'warning',
      req,
      userId: req.user ? req.user.id : null,
      details: { path: req.originalUrl.split('?')[0], method: req.method, requiredRole: role },
    });
    return res.status(403).json({ error: 'Forbidden' });
  };
}

module.exports = { requireAuth, requireRole };
