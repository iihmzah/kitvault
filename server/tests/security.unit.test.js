'use strict';

// Unit tests for the two core security modules: field encryption (AES-256-GCM)
// and password handling (policy + bcrypt). No database or server is needed.

const { encryptField, decryptField } = require('../src/security/crypto');
const {
  checkPasswordPolicy,
  hashPassword,
  verifyPassword,
} = require('../src/security/password');

describe('field encryption (AES-256-GCM)', () => {
  test('round-trips ASCII text', () => {
    const enc = encryptField('+962 79 123 4567');
    expect(enc).toMatch(/^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
    expect(enc).not.toContain('123 4567');
    expect(decryptField(enc)).toBe('+962 79 123 4567');
  });

  test('round-trips Arabic / Unicode text', () => {
    expect(decryptField(encryptField('عمّان ✓'))).toBe('عمّان ✓');
  });

  test('uses a 12-byte IV and a 16-byte auth tag', () => {
    const [, iv, tag] = encryptField('x').split(':');
    expect(Buffer.from(iv, 'base64')).toHaveLength(12);
    expect(Buffer.from(tag, 'base64')).toHaveLength(16);
  });

  test('two encryptions of the same text differ (random IV)', () => {
    expect(encryptField('same text')).not.toBe(encryptField('same text'));
  });

  test('tampering with one character of the ciphertext throws', () => {
    const enc = encryptField('Amman, Jordan');
    const parts = enc.split(':');
    const ct = parts[3];
    // Flip the first character to a different base64 character.
    parts[3] = (ct[0] === 'A' ? 'B' : 'A') + ct.slice(1);
    expect(() => decryptField(parts.join(':'))).toThrow();
  });

  test('tampering with the auth tag throws', () => {
    const parts = encryptField('Amman').split(':');
    parts[2] = (parts[2][0] === 'A' ? 'B' : 'A') + parts[2].slice(1);
    expect(() => decryptField(parts.join(':'))).toThrow();
  });

  test('malformed or unknown-version values throw', () => {
    expect(() => decryptField('not encrypted')).toThrow();
    expect(() => decryptField(encryptField('x').replace(/^v1:/, 'v9:'))).toThrow();
  });

  test('null stays null', () => {
    expect(encryptField(null)).toBeNull();
    expect(decryptField(null)).toBeNull();
  });
});

describe('password policy', () => {
  const email = 'ahmad@x.test';

  test("'Short1!' fails on length", () => {
    const r = checkPasswordPolicy('Short1!', email);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/10/);
  });

  test('more than 128 characters fails on length', () => {
    const r = checkPasswordPolicy('Aa1!' + 'x'.repeat(125), email);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/128/);
  });

  test("'alllowercase1!' fails on missing upper-case letter", () => {
    const r = checkPasswordPolicy('alllowercase1!', email);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/upper/i);
  });

  test('missing lower-case, digit or symbol each fail', () => {
    expect(checkPasswordPolicy('ALLUPPERCASE1!', email).errors.join(' ')).toMatch(/lower/i);
    expect(checkPasswordPolicy('NoDigitsHere!!', email).errors.join(' ')).toMatch(/digit/i);
    expect(checkPasswordPolicy('NoSymbolsHere12', email).errors.join(' ')).toMatch(/symbol/i);
  });

  test("'Password123!' and 'password123!' fail the common-password list", () => {
    for (const pw of ['Password123!', 'password123!']) {
      const r = checkPasswordPolicy(pw, email);
      expect(r.ok).toBe(false);
      expect(r.errors.join(' ')).toMatch(/common/i);
    }
  });

  test("'ahmad.Strong#2026' fails for ahmad@x.test (contains email local-part)", () => {
    const r = checkPasswordPolicy('ahmad.Strong#2026', email);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/email/i);
  });

  test('local-part check is case-insensitive', () => {
    expect(checkPasswordPolicy('AHMAD.Strong#2026', email).ok).toBe(false);
  });

  test("'Vintage#Kit2017' is accepted", () => {
    expect(checkPasswordPolicy('Vintage#Kit2017', email)).toEqual({ ok: true, errors: [] });
  });
});

describe('password hashing (bcrypt)', () => {
  test('hash uses bcrypt $2b$ with cost 12', async () => {
    const hash = await hashPassword('Vintage#Kit2017');
    expect(hash.startsWith('$2b$12$')).toBe(true);
  });

  test('verify returns true for the right password and false for a wrong one', async () => {
    const hash = await hashPassword('Vintage#Kit2017');
    await expect(verifyPassword('Vintage#Kit2017', hash)).resolves.toBe(true);
    await expect(verifyPassword('Vintage#Kit2018', hash)).resolves.toBe(false);
  });

  test('verify with a null hash returns false (unknown user)', async () => {
    await expect(verifyPassword('Vintage#Kit2017', null)).resolves.toBe(false);
  });
});
