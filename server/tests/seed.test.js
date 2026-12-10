'use strict';

// Task 9: seed catalogue, seed accounts and generated jersey artwork.

const fs = require('fs');
const path = require('path');
const { ipKeyGenerator } = require('express-rate-limit');
const { startServer, login } = require('./helpers');
const { pool } = require('../src/db/pool');
const config = require('../src/config');
const { applySchema, applySeed } = require('../scripts/db-init');
const { checkPasswordPolicy } = require('../src/security/password');
const { globalLimiter, loginLimiter } = require('../src/middleware/rateLimits');

const SEED_DIR = path.resolve(__dirname, '../uploads/seed');
let srv;

beforeAll(async () => {
  // Same steps as "npm run db:init" does for the main database, on the test database.
  await applySchema(config.db.database);
  await applySeed(config.db.database);
  srv = await startServer();
});

afterAll(async () => {
  await srv.close();
  await pool.end();
});

beforeEach(async () => {
  await globalLimiter.resetKey(ipKeyGenerator('127.0.0.1'));
  for (const e of ['admin@kitvault.test', 'user@kitvault.test']) await loginLimiter.resetKey(`${ipKeyGenerator('127.0.0.1')}|${e}`);
});

test('at least 40 active products, both sports, both eras, gear categories', async () => {
  const [[{ n }]] = await pool.execute('SELECT COUNT(*) AS n FROM products WHERE is_active = 1');
  expect(Number(n)).toBeGreaterThanOrEqual(40);
  const [sports] = await pool.execute('SELECT DISTINCT sport FROM products');
  expect(sports.map((r) => r.sport).sort()).toEqual(['basketball', 'football']);
  const [eras] = await pool.execute('SELECT DISTINCT era FROM products');
  expect(eras.map((r) => r.era).sort()).toEqual(['current', 'vintage']);
  const [cats] = await pool.execute('SELECT DISTINCT category FROM products');
  expect(cats.map((r) => r.category)).toEqual(expect.arrayContaining(['jersey', 'shorts', 'socks', 'ball', 'scarf']));
});

test('at least 10 football clubs incl. the Jordanian ones, 5 basketball teams', async () => {
  const [clubs] = await pool.execute("SELECT DISTINCT club FROM products WHERE sport = 'football' AND club IS NOT NULL");
  expect(clubs.length).toBeGreaterThanOrEqual(10);
  expect(clubs.map((c) => c.club)).toEqual(expect.arrayContaining(['Real Madrid', 'Al-Faisaly', 'Al-Wehdat']));
  const [teams] = await pool.execute("SELECT DISTINCT club FROM products WHERE sport = 'basketball' AND club IS NOT NULL");
  expect(teams.length).toBeGreaterThanOrEqual(5);
});

test('vintage variants have stock 1-3, current jersey variants 5-25', async () => {
  const [vintage] = await pool.execute(
    "SELECT v.stock FROM product_variants v JOIN products p ON p.id = v.product_id WHERE p.era = 'vintage'"
  );
  expect(vintage.length).toBeGreaterThan(0);
  expect(vintage.every((r) => r.stock >= 1 && r.stock <= 3)).toBe(true);
  const [current] = await pool.execute(
    "SELECT v.stock FROM product_variants v JOIN products p ON p.id = v.product_id WHERE p.era = 'current' AND p.category = 'jersey'"
  );
  expect(current.every((r) => r.stock >= 5 && r.stock <= 25)).toBe(true);
});

test('README accounts log in through the real login route; passwords pass the policy', async () => {
  expect(checkPasswordPolicy('Vault#Keeper2026', 'admin@kitvault.test').ok).toBe(true);
  expect(checkPasswordPolicy('Retro#Jersey2017', 'user@kitvault.test').ok).toBe(true);

  const admin = srv.agent();
  const res = await login(admin, 'admin@kitvault.test', 'Vault#Keeper2026');
  expect(res.status).toBe(200);
  expect(res.body.user.role).toBe('admin');
  await admin.get('/api/admin/dashboard').expect(200);

  const user = srv.agent();
  const u = await login(user, 'user@kitvault.test', 'Retro#Jersey2017');
  expect(u.status).toBe(200);
  expect(u.body.user.role).toBe('user');
});

test('seed password hashes are bcrypt cost 12', async () => {
  const [rows] = await pool.execute('SELECT password_hash FROM users');
  expect(rows).toHaveLength(2);
  expect(rows.every((r) => r.password_hash.startsWith('$2b$12$'))).toBe(true);
});

test('every product has a generated SVG that exists and holds no script, link, image or logo', async () => {
  const [rows] = await pool.execute('SELECT slug, image_path FROM products');
  for (const { slug, image_path: img } of rows) {
    expect(img).toBe(`/uploads/seed/${slug}.svg`);
    const file = path.join(SEED_DIR, `${slug}.svg`);
    expect(fs.existsSync(file)).toBe(true);
    const svg = fs.readFileSync(file, 'utf8');
    expect(svg.startsWith('<svg')).toBe(true);
    // Only shapes and the season text: no embedded images (crests), scripts, links or events.
    expect(svg).not.toMatch(/<script|<image|<a[\s>]|href|on\w+=|<foreignObject/i);
  }
});

test('seed artwork is served by the app as SVG with nosniff', async () => {
  const [[p]] = await pool.execute('SELECT image_path FROM products LIMIT 1');
  const res = await srv.agent().get(p.image_path).expect(200);
  expect(res.headers['content-type']).toMatch(/image\/svg\+xml/);
  expect(res.headers['x-content-type-options']).toBe('nosniff');
});
