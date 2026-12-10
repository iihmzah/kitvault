'use strict';

// Password policy and hashing (spec §7.2).
// The server is the authority on the policy; the UI strength meter is only a hint.

const fs = require('fs');
const path = require('path');
// Native bcrypt (v6) loads on Node v26 from its bundled prebuilt binary, so bcryptjs
// was not needed. Both produce the same "$2b$" hashes, so they are interchangeable.
const bcrypt = require('bcrypt');

// Cost 12 = 2^12 rounds: ~0.25 s per hash. Slow on purpose, so an attacker who steals
// the hashes can only try a few guesses per second per core instead of billions.
const BCRYPT_COST = 12;

const MIN_LENGTH = 10;
// Upper bound stops a "long password" DoS (huge inputs to hash). Note bcrypt only uses
// the first 72 bytes; 72 bytes is still far beyond brute-force range.
const MAX_LENGTH = 128;

// Top 10,000 most common passwords (SecLists 10k-most-common.txt), one per line, lower-case.
// Attackers try these first (credential stuffing / dictionary attacks), so we refuse them.
// Loaded once into a Set for O(1) lookups.
const COMMON = new Set(
  fs
    .readFileSync(path.join(__dirname, 'common-passwords.txt'), 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim().toLowerCase())
    .filter(Boolean),
);

// A real bcrypt hash (cost 12) of a random value nobody knows. When a login names an
// unknown email we still run a full bcrypt compare against this, so the response takes
// the same time as for a real account and timing cannot reveal which emails exist.
const DUMMY_HASH = '$2b$12$QuwTvUsdFU.e5SaBkJhff./vZ9s90cc71tM9UaBZ2gJqUnotvBflK';

function isCommon(password) {
  // Compare lower-case: "Password" is no stronger than "password" to a dictionary attack.
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) return true;
  // Also strip trailing digits/symbols: "Password123!" is just "password" plus the
  // decoration every cracking tool tries first, so it is as weak as the bare word.
  const base = lower.replace(/[^\p{L}]+$/u, '');
  return base !== lower && COMMON.has(base);
}

/**
 * Checks a new password against the policy.
 * @returns {{ ok: boolean, errors: string[] }}
 */
function checkPasswordPolicy(password, email) {
  if (typeof password !== 'string') {
    return { ok: false, errors: ['Password is required.'] };
  }
  const errors = [];
  // Count characters (code points), not UTF-16 units, so emoji/Arabic count as typed.
  const length = [...password].length;
  // Length is the biggest factor in resisting brute force.
  if (length < MIN_LENGTH || length > MAX_LENGTH) {
    errors.push(`Password must be ${MIN_LENGTH}–${MAX_LENGTH} characters long.`);
  }
  // Requiring all four character classes enlarges the search space a guesser must cover.
  if (!/\p{Lu}/u.test(password)) errors.push('Password must contain an upper-case letter.');
  if (!/\p{Ll}/u.test(password)) errors.push('Password must contain a lower-case letter.');
  if (!/\p{Nd}/u.test(password)) errors.push('Password must contain a digit.');
  if (!/[^\p{L}\p{N}\s]/u.test(password)) errors.push('Password must contain a symbol.');

  // Passwords built from the user's own email are the first thing a targeted attacker tries.
  const localPart = String(email || '').split('@')[0].toLowerCase();
  // Skip 1–2 character local-parts: banning a single letter would reject almost every
  // password while adding no real protection.
  if (localPart.length >= 3 && password.toLowerCase().includes(localPart)) {
    errors.push('Password must not contain your email name.');
  }

  if (isCommon(password)) {
    errors.push('This password is too common. Choose something less predictable.');
  }
  return { ok: errors.length === 0, errors };
}

/** Hashes a password with bcrypt (a unique random salt is generated and embedded). */
function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_COST);
}

/**
 * Checks a password against a stored hash. hash = null means "no such user": we still
 * compare against DUMMY_HASH (same cost, same time) and then return false.
 */
async function verifyPassword(password, hash) {
  if (typeof password !== 'string') password = '';
  if (!hash) {
    // Equal timing for unknown accounts prevents user enumeration (spec §7.2).
    await bcrypt.compare(password, DUMMY_HASH);
    return false;
  }
  // bcrypt.compare re-hashes with the salt stored in the hash and compares in constant time.
  return bcrypt.compare(password, hash);
}

module.exports = { checkPasswordPolicy, hashPassword, verifyPassword, BCRYPT_COST };
