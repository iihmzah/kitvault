'use strict';

// Authentication logic (spec §7.2, §7.7): registration with email verification, and login
// with generic errors, equal timing and per-account lockout. HTTP details (status codes,
// sessions, logging) live in routes/auth.js.

const crypto = require('crypto');
const config = require('../config');
const { withTransaction } = require('../db/pool');
const { hashPassword, verifyPassword } = require('../security/password');
const userRepo = require('../repositories/userRepo');
const mailer = require('./mailer');

/** SHA-256 hex of a token. Only this is stored, so a DB leak does not expose usable links. */
function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Creates an unverified account and emails a verification link.
 * Returns { created: false } for an email that already exists: the caller answers exactly
 * as for a new account, so registration cannot reveal who has an account. For an existing
 * UNVERIFIED account a fresh link is mailed to that address (its owner may have missed the
 * 24 h window); the submitted password and name are ignored, so nobody can take it over.
 * A verified account gets no email.
 */
async function register({ email, password, fullName }) {
  // Hash BEFORE checking for duplicates, so both paths spend the same bcrypt time
  // (response time does not reveal whether the email is registered).
  const passwordHash = await hashPassword(password);
  // 32 bytes from the CSPRNG = 256 bits: impossible to guess. base64url is safe in a URL.
  const rawToken = crypto.randomBytes(32).toString('base64url');

  let userId;
  try {
    // User and token are written together: never a user without a way to verify.
    userId = await withTransaction(async (conn) => {
      const id = await userRepo.insertUser(conn, { email, passwordHash, fullName });
      await userRepo.insertVerifyToken(conn, id, hashToken(rawToken));
      return id;
    });
  } catch (err) {
    // The UNIQUE email index decides (race-safe: two parallel sign-ups cannot both win).
    // A duplicate is not an error for the caller: same answer, no email (no enumeration).
    if (err.code !== 'ER_DUP_ENTRY') throw err;
    const resent = await withTransaction((conn) => userRepo.replaceVerifyToken(conn, email, hashToken(rawToken)));
    if (resent) await sendVerifyMail(email, rawToken);
    return { created: false };
  }

  await sendVerifyMail(email, rawToken, fullName);
  return { created: true, userId };
}

async function sendVerifyMail(email, rawToken, fullName) {
  // The raw token exists only in this email; the database keeps only its hash.
  const link = `${config.appUrl}/verify-email?token=${rawToken}`;
  await mailer.send({
    to: email,
    subject: 'Verify your KitVault account',
    // The name is HTML-escaped: user input must not inject markup into the email. A resend
    // uses no name at all: the name in a repeated sign-up was typed by an unknown person.
    html:
      (fullName ? `<p>Hi ${mailer.escapeHtml(fullName)},</p>` : '<p>Hi,</p>') +
      `<p>Confirm your email to activate your KitVault account:</p>` +
      `<p><a href="${link}">${link}</a></p>` +
      '<p>This link expires in 24 hours and can be used once.</p>',
  });
}

/** Verifies an email with the raw token from the link. Returns the user id or null. */
async function verifyEmail(rawToken) {
  // Look up by hash: the stored hash itself is useless as a token (it would be hashed again).
  return withTransaction((conn) => userRepo.consumeVerifyToken(conn, hashToken(rawToken)));
}

/**
 * Checks a login attempt. Returns { outcome, user, lockedNow } where outcome is one of
 * 'ok' | 'invalid' | 'locked' | 'unverified' | 'inactive'. reason explains 'invalid'
 * for the logs ('unknown_email' | 'bad_password'); the client never sees it.
 */
async function login({ email, password, ip }) {
  const user = await userRepo.findByEmail(email);

  // ALWAYS run bcrypt, against a dummy hash when the email is unknown (verifyPassword(pw, null)),
  // so an unknown email takes as long as a wrong password: timing cannot enumerate accounts.
  const passwordOk = await verifyPassword(password, user ? user.password_hash : null);

  if (!user) return { outcome: 'invalid', reason: 'unknown_email', user: null };

  // Locked accounts are refused even with the correct password: otherwise the lock would
  // not stop a guesser, it would only tell them when they had guessed right.
  if (user.is_locked) return { outcome: 'locked', user };

  if (!passwordOk) {
    const { locked } = await userRepo.recordFailedLogin(user.id);
    return { outcome: 'invalid', reason: 'bad_password', user, lockedNow: locked };
  }

  // These are only revealed to someone who knows the password.
  if (!user.is_active) return { outcome: 'inactive', user };
  if (!user.is_verified) return { outcome: 'unverified', user };

  // Success ends the "consecutive failures" run and clears an expired lock.
  await userRepo.recordSuccessfulLogin(user.id, ip);
  return { outcome: 'ok', user };
}

module.exports = { register, verifyEmail, login, hashToken };
