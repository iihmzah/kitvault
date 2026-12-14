'use strict';

// Data access for users and email tokens. Every query uses "?" placeholders (prepared
// statements), so user input is always sent as data, never as SQL (SQL injection defence).
// Times are computed with the database clock (NOW()) so lock and expiry checks never
// depend on the app server's clock agreeing with the database.

const { pool } = require('../db/pool');
const { encryptField, decryptField } = require('../security/crypto');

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
/**
 * Fresh verification link for an account that is STILL unverified. Older unused links are
 * retired first, so only the newest one works. Returns false (nothing written) if the account
 * is verified - the WHERE re-checks it under a row lock, so a concurrent verify cannot race it.
 */
async function replaceVerifyToken(conn, email, tokenHash) {
  const [rows] = await conn.execute('SELECT id FROM users WHERE email = ? AND is_verified = 0 FOR UPDATE', [email]);
  if (!rows[0]) return false;
  await conn.execute(
    "UPDATE email_tokens SET used_at = NOW() WHERE user_id = ? AND purpose = 'verify' AND used_at IS NULL",
    [rows[0].id]
  );
  await insertVerifyToken(conn, rows[0].id, tokenHash);
  return true;
}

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

/** Profile with personal data DECRYPTED for its owner. address is null until one is saved. */
async function getProfile(userId) {
  const [rows] = await pool.execute(
    `SELECT u.email, u.full_name, u.phone_enc, a.line1_enc, a.city_enc, a.country, a.postal_enc
       FROM users u LEFT JOIN addresses a ON a.user_id = u.id
      WHERE u.id = ?`,
    [userId]
  );
  const r = rows[0];
  if (!r) return null;
  return {
    email: r.email,
    fullName: r.full_name,
    phone: decryptField(r.phone_enc),
    address: r.line1_enc
      ? { line1: decryptField(r.line1_enc), city: decryptField(r.city_enc), country: r.country, postal: decryptField(r.postal_enc) }
      : null,
  };
}

/**
 * Updates name, phone and address. Phone and address parts are ENCRYPTED before they reach
 * SQL (a stolen DB dump does not reveal them). Only these columns can change: email, role,
 * is_active etc. are not parameters, so a request cannot touch them (mass assignment).
 * phone/address === null clears them; undefined leaves them as they are.
 */
async function updateProfile(conn, userId, { fullName, phone, address }) {
  await conn.execute('UPDATE users SET full_name = ? WHERE id = ?', [fullName, userId]);
  if (phone !== undefined) await conn.execute('UPDATE users SET phone_enc = ? WHERE id = ?', [encryptField(phone), userId]);
  if (address === null) {
    await conn.execute('DELETE FROM addresses WHERE user_id = ?', [userId]);
  } else if (address) {
    // One address per user (UNIQUE user_id): insert the first time, replace afterwards.
    await conn.execute(
      `INSERT INTO addresses (user_id, line1_enc, city_enc, country, postal_enc) VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE line1_enc = VALUES(line1_enc), city_enc = VALUES(city_enc),
                               country = VALUES(country), postal_enc = VALUES(postal_enc)`,
      [userId, encryptField(address.line1), encryptField(address.city), address.country, encryptField(address.postal ?? null)]
    );
  }
}

/** The bcrypt hash, only for verifying the current password on a password change. */
async function getPasswordHash(userId) {
  const [rows] = await pool.execute('SELECT password_hash FROM users WHERE id = ?', [userId]);
  return rows[0] ? rows[0].password_hash : null;
}

async function setPasswordHash(userId, hash) {
  await pool.execute('UPDATE users SET password_hash = ? WHERE id = ?', [hash, userId]);
}

/**
 * Deletes every stored session of this user EXCEPT keepSessionId. After a password change,
 * anyone who stole a session cookie (or is still logged in elsewhere) is logged out at once -
 * the point of server-side sessions (spec §7.3).
 */
async function deleteOtherSessions(userId, keepSessionId) {
  await pool.execute(
    "DELETE FROM sessions WHERE JSON_EXTRACT(data, '$.userId') = ? AND session_id <> ?",
    [userId, keepSessionId]
  );
}

// ---------------------------------------------------------------------------------------
// Admin functions (routes/admin/users.js). The password hash is never selected here.
// ---------------------------------------------------------------------------------------

const ADMIN_USER_COLUMNS = `id, email, full_name, role, is_active, is_verified, is_flagged, flag_reason,
  last_login_at, last_login_ip, created_at`;

function toAdminUser(u) {
  return {
    id: u.id, email: u.email, fullName: u.full_name, role: u.role,
    isActive: Boolean(u.is_active), isVerified: Boolean(u.is_verified), isFlagged: Boolean(u.is_flagged),
    flagReason: u.flag_reason, lastLoginAt: u.last_login_at, lastLoginIp: u.last_login_ip, createdAt: u.created_at,
  };
}

async function adminListUsers({ flagged, page, limit }) {
  // Fixed SQL fragment chosen by a boolean, never text from the request.
  const where = flagged ? 'is_flagged = 1' : '1 = 1';
  const [[{ total }]] = await pool.execute(`SELECT COUNT(*) AS total FROM users WHERE ${where}`);
  const [rows] = await pool.execute(
    `SELECT ${ADMIN_USER_COLUMNS} FROM users WHERE ${where} ORDER BY is_flagged DESC, created_at DESC, id DESC LIMIT ? OFFSET ?`,
    [String(limit), String((page - 1) * limit)]
  );
  const count = Number(total);
  return { items: rows.map(toAdminUser), total: count, page, pages: Math.ceil(count / limit) };
}

async function adminGetUser(id) {
  const [rows] = await pool.execute(`SELECT ${ADMIN_USER_COLUMNS} FROM users WHERE id = ?`, [id]);
  return rows[0] ? toAdminUser(rows[0]) : null;
}

/** Only is_active and the flag can be changed by an admin here (never role or email). */
async function adminUpdateUser(id, { isActive, clearFlag }) {
  if (isActive !== undefined) await pool.execute('UPDATE users SET is_active = ? WHERE id = ?', [isActive ? 1 : 0, id]);
  if (clearFlag) await pool.execute('UPDATE users SET is_flagged = 0, flag_reason = NULL WHERE id = ?', [id]);
}

/** Deletes every session of a user (deactivation: logged out everywhere at once). */
async function deleteAllSessions(userId) {
  await pool.execute("DELETE FROM sessions WHERE JSON_EXTRACT(data, '$.userId') = ?", [userId]);
}

module.exports = {
  replaceVerifyToken,
  findByEmail,
  findPublicById,
  insertUser,
  insertVerifyToken,
  consumeVerifyToken,
  recordFailedLogin,
  recordSuccessfulLogin,
  getProfile,
  updateProfile,
  getPasswordHash,
  setPasswordHash,
  deleteOtherSessions,
  adminListUsers,
  adminGetUser,
  adminUpdateUser,
  deleteAllSessions,
  MAX_FAILED_LOGINS,
  LOCK_MINUTES,
};
