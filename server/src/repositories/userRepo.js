'use strict';

// Data access for users and email tokens. Every query uses "?" placeholders (prepared
// statements), so user input is always sent as data, never as SQL (SQL injection defence).
// Times are computed with the database clock (NOW()) so lock and expiry checks never
// depend on the app server's clock agreeing with the database.

const { pool } = require('../db/pool');

// Spec §7.7: lockout after this many CONSECUTIVE failures, for LOCK_MINUTES.
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
// Spec: verification links expire after 24 hours.
const VERIFY_TOKEN_HOURS = 24;

/** The login lookup. is_locked is decided by the database clock. */
async function findByEmail(email) {
  const [rows] = await pool.execute(
    `SELECT id, email, password_hash, full_name, role, is_active, is_verified,
            (locked_until IS NOT NULL AND locked_until > NOW()) AS is_locked
       FROM users WHERE email = ?`,
    [email]
  );
  return rows[0] || null;
}

/** Public profile fields only - the password hash never leaves the repository here. */
async function findPublicById(id) {
  const [rows] = await pool.execute('SELECT id, email, full_name, role FROM users WHERE id = ?', [id]);
  const u = rows[0];
  return u ? { id: u.id, email: u.email, fullName: u.full_name, role: u.role } : null;
}

/** Inserts a new, unverified, normal user. role is NOT a parameter: registration can never create an admin. */
async function insertUser(conn, { email, passwordHash, fullName }) {
  const [result] = await conn.execute(
    "INSERT INTO users (email, password_hash, full_name, role, is_verified) VALUES (?, ?, ?, 'user', 0)",
    [email, passwordHash, fullName]
  );
  return result.insertId;
}

/** Stores the SHA-256 of a verification token (never the token itself) with a 24 h expiry. */
async function insertVerifyToken(conn, userId, tokenHash) {
  await conn.execute(
    `INSERT INTO email_tokens (user_id, token_hash, purpose, expires_at)
     VALUES (?, ?, 'verify', NOW() + INTERVAL ? HOUR)`,
    [userId, tokenHash, VERIFY_TOKEN_HOURS]
  );
}

/**
 * Uses a verification token: marks it used and the user verified, in one transaction.
 * Returns the user id, or null if the token is unknown, expired or already used.
 */
async function consumeVerifyToken(conn, tokenHash) {
  // FOR UPDATE locks the token row, so two simultaneous clicks cannot both use it (single use).
  const [rows] = await conn.execute(
    `SELECT id, user_id FROM email_tokens
      WHERE token_hash = ? AND purpose = 'verify' AND used_at IS NULL AND expires_at > NOW()
      FOR UPDATE`,
    [tokenHash]
  );
  const tok = rows[0];
  if (!tok) return null;
  // used_at makes the token single-use: a leaked old link cannot be replayed.
  await conn.execute('UPDATE email_tokens SET used_at = NOW() WHERE id = ?', [tok.id]);
  await conn.execute('UPDATE users SET is_verified = 1 WHERE id = ?', [tok.user_id]);
  return tok.user_id;
}

/**
 * Counts one failed login. On the 5th consecutive failure the account is locked for
 * 15 minutes and the counter restarts, so every new lock needs 5 fresh failures.
 * Returns { locked: true } only for the request that caused the lock.
 */
async function recordFailedLogin(userId) {
  // Increment in SQL (not read-modify-write in JS) so parallel attempts are all counted.
  await pool.execute('UPDATE users SET failed_login_count = failed_login_count + 1 WHERE id = ?', [userId]);
  // The WHERE makes this atomic: under parallel requests exactly one of them sets the lock
  // (affectedRows = 1), so ACCOUNT_LOCKED is logged once.
  const [result] = await pool.execute(
    `UPDATE users SET locked_until = NOW() + INTERVAL ? MINUTE, failed_login_count = 0
      WHERE id = ? AND failed_login_count >= ?`,
    [LOCK_MINUTES, userId, MAX_FAILED_LOGINS]
  );
  return { locked: result.affectedRows === 1 };
}

/** Successful login: clears the failure counter and any expired lock, records time and IP. */
async function recordSuccessfulLogin(userId, ip) {
  await pool.execute(
    `UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = NOW(), last_login_ip = ?
      WHERE id = ?`,
    [ip, userId]
  );
}

module.exports = {
  findByEmail,
  findPublicById,
  insertUser,
  insertVerifyToken,
  consumeVerifyToken,
  recordFailedLogin,
  recordSuccessfulLogin,
  MAX_FAILED_LOGINS,
  LOCK_MINUTES,
};
