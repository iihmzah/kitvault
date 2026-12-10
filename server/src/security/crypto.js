'use strict';

// Field-level encryption for sensitive columns (phone, address, card last4).
// If the database is leaked (backup, SQL injection elsewhere), these columns are
// unreadable without DATA_ENCRYPTION_KEY, which lives only in .env, never in the DB.
//
// Stored format: "v1:<iv base64>:<auth tag base64>:<ciphertext base64>"

const crypto = require('crypto');
const config = require('../config');

// AES-256-GCM is authenticated encryption: it hides the data AND detects any change
// to it, so an attacker with DB write access cannot silently alter a stored value.
const ALGORITHM = 'aes-256-gcm';
// 12 bytes is the IV size GCM is designed for (NIST SP 800-38D); other sizes are weaker.
const IV_BYTES = 12;
// Full 16-byte tag: shorter tags make forgeries easier to guess.
const TAG_BYTES = 16;
// The version prefix names the key, so keys can be rotated later: new data gets "v2",
// and old "v1" rows can still be read and re-encrypted.
const VERSION = 'v1';

/** Encrypts a string. null/undefined stays null (optional fields). */
function encryptField(plain) {
  if (plain === null || plain === undefined) return null;
  // A fresh random IV for every value: reusing an IV with the same key in GCM leaks
  // the XOR of plaintexts and the authentication key. It also means equal inputs give
  // different outputs, so an attacker cannot spot users with the same address.
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, config.dataKey, iv, { authTagLength: TAG_BYTES });
  // Encrypt the UTF-8 bytes so Arabic / Unicode text round-trips exactly.
  const ct = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64'), tag.toString('base64'), ct.toString('base64')].join(':');
}

/** Decrypts a value from encryptField. Throws if the value was tampered with or is malformed. */
function decryptField(enc) {
  if (enc === null || enc === undefined) return null;
  const parts = String(enc).split(':');
  // Reject anything not in our exact format instead of guessing: unknown versions
  // or plaintext sneaking into an encrypted column should fail loudly.
  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error('Invalid encrypted value');
  }
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const ct = Buffer.from(parts[3], 'base64');
  // Check sizes explicitly: Node would otherwise accept a truncated tag, which makes
  // forging a valid-looking value far easier.
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new Error('Invalid encrypted value');
  }
  const decipher = crypto.createDecipheriv(ALGORITHM, config.dataKey, iv, { authTagLength: TAG_BYTES });
  // The tag is verified in final(): if any byte of iv, tag or ciphertext changed,
  // final() throws and no forged plaintext is ever returned.
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

module.exports = { encryptField, decryptField };
