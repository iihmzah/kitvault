'use strict';

// Usage: npm run gen:secrets
// Creates .env from .env.example (if .env is missing) and fills SESSION_SECRET and
// DATA_ENCRYPTION_KEY with fresh random values IF they are empty. Existing values are
// never overwritten: replacing DATA_ENCRYPTION_KEY would make already-encrypted data unreadable.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '../..');
const ENV_FILE = path.join(ROOT, '.env');
const EXAMPLE_FILE = path.join(ROOT, '.env.example');

// crypto.randomBytes uses the OS cryptographically secure random generator
// (never Math.random, which is predictable).
const generators = {
  // 48 random bytes -> 96 hex chars, far above the 32-char minimum enforced by config.
  SESSION_SECRET: () => crypto.randomBytes(48).toString('hex'),
  // Exactly 32 random bytes = a 256-bit AES key, stored as base64.
  DATA_ENCRYPTION_KEY: () => crypto.randomBytes(32).toString('base64'),
};

let text = fs.existsSync(ENV_FILE)
  ? fs.readFileSync(ENV_FILE, 'utf8')
  : fs.readFileSync(EXAMPLE_FILE, 'utf8');

for (const [name, generate] of Object.entries(generators)) {
  const line = new RegExp(`^${name}=(.*)$`, 'm');
  const match = text.match(line);
  if (match && match[1].trim() !== '') {
    console.log(`${name}: already set, kept`);
    continue;
  }
  const entry = `${name}=${generate()}`;
  text = match ? text.replace(line, entry) : `${text.replace(/\s*$/, '\n')}${entry}\n`;
  // Only the variable NAME is printed - the secret value never goes to the console.
  console.log(`${name}: generated`);
}

// mode 0o600 = readable/writable by the owner only (applies on Linux/macOS; on Windows
// the file inherits the user-profile folder permissions).
fs.writeFileSync(ENV_FILE, text, { mode: 0o600 });
console.log(`Wrote ${path.relative(ROOT, ENV_FILE)}`);
