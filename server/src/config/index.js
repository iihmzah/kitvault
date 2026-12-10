'use strict';

// Central configuration. Every setting comes from environment variables (.env),
// so no secret is ever written in the source code or committed to git.

const path = require('path');

// .env lives in the repository root (two levels above server/src/config).
// dotenv never overrides variables that are already set (e.g. NODE_ENV=test set by Jest).
require('dotenv').config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });

function required(name) {
  const value = process.env[name];
  // Fail fast at startup: running with a missing secret would silently weaken security.
  if (value === undefined || value === '') {
    throw new Error(`Missing required environment variable ${name} (run "npm run gen:secrets")`);
  }
  return value;
}

function intOr(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer`);
  return n;
}

const env = process.env.NODE_ENV || 'development';

// SESSION_SECRET signs the session cookie. A short secret could be brute-forced,
// letting an attacker forge cookies, so we refuse anything under 32 characters.
const sessionSecret = required('SESSION_SECRET');
if (sessionSecret.length < 32) {
  throw new Error('SESSION_SECRET must be at least 32 characters');
}

// DATA_ENCRYPTION_KEY is the AES-256-GCM key for encrypted columns (phone, address, card last4).
// AES-256 needs exactly 32 bytes; a wrong-sized key would either crash later or mean weaker
// crypto, so we validate it here, once, at startup.
const rawKey = required('DATA_ENCRYPTION_KEY');
if (!/^[A-Za-z0-9+/]+={0,2}$/.test(rawKey)) {
  throw new Error('DATA_ENCRYPTION_KEY must be base64');
}
const dataKey = Buffer.from(rawKey, 'base64');
if (dataKey.length !== 32) {
  throw new Error('DATA_ENCRYPTION_KEY must decode to exactly 32 bytes');
}

const mainDb = process.env.DB_NAME || 'kitvault';
const testDb = process.env.DB_NAME_TEST || 'kitvault_test';
// Tests wipe and recreate every table. If the test DB name equals the real DB name,
// a test run would destroy real data, so we refuse to start.
if (env === 'test' && testDb === mainDb) {
  throw new Error('DB_NAME_TEST must differ from DB_NAME (tests erase the test database)');
}

const config = Object.freeze({
  env,
  httpsPort: intOr('HTTPS_PORT', 8443),
  httpPort: intOr('HTTP_PORT', 8080),
  // Spec §7.7: 300 API requests / 15 min / IP. Overridable for load or e2e test runs only;
  // leave unset in normal use.
  globalRateLimit: intOr('GLOBAL_RATE_LIMIT', 300),
  appUrl: process.env.APP_URL || 'https://localhost:8443',
  db: Object.freeze({
    host: process.env.DB_HOST || 'localhost',
    port: intOr('DB_PORT', 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    // Under Jest (NODE_ENV=test) we always use the separate test database.
    database: env === 'test' ? testDb : mainDb,
  }),
  sessionSecret,
  dataKey,
  // Uploaded product images live OUTSIDE src/ (never executed, never mixed with code).
  // Tests use a throw-away folder so they do not litter the real uploads folder.
  uploadDir: env === 'test'
    ? require('path').join(require('os').tmpdir(), 'kitvault-test-uploads')
    : require('path').join(__dirname, '..', '..', 'uploads'),
});

module.exports = config;
