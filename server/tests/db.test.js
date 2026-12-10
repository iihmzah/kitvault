'use strict';

const { resetDb } = require('./helpers');
const { pool, withTransaction } = require('../src/db/pool');

const EXPECTED_TABLES = [
  'users', 'addresses', 'email_tokens', 'products', 'product_variants', 'cart_items',
  'orders', 'order_items', 'payments', 'sessions', 'security_logs', 'mail_outbox',
];

beforeAll(async () => {
  await resetDb();
});

afterAll(async () => {
  await pool.end();
});

test('schema creates all tables', async () => {
  const [rows] = await pool.query('SHOW TABLES');
  const tables = rows.map((r) => Object.values(r)[0]);
  for (const t of EXPECTED_TABLES) {
    expect(tables).toContain(t);
  }
});

test('tables use utf8mb4 so Arabic text and emoji are stored safely', async () => {
  const [rows] = await pool.execute(
    'SELECT TABLE_NAME, TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()'
  );
  for (const r of rows) {
    expect(r.TABLE_COLLATION).toMatch(/^utf8mb4_/);
  }
});

test('withTransaction commits on success', async () => {
  const result = await withTransaction(async (conn) => {
    await conn.execute(
      'INSERT INTO mail_outbox (to_email, subject, body_html) VALUES (?, ?, ?)',
      ['commit@kitvault.test', 'committed', '<p>ok</p>']
    );
    return 'done';
  });
  expect(result).toBe('done');
  const [rows] = await pool.execute('SELECT id FROM mail_outbox WHERE to_email = ?', ['commit@kitvault.test']);
  expect(rows).toHaveLength(1);
});

test('withTransaction rolls back on throw', async () => {
  await expect(
    withTransaction(async (conn) => {
      await conn.execute(
        'INSERT INTO mail_outbox (to_email, subject, body_html) VALUES (?, ?, ?)',
        ['rollback@kitvault.test', 'should vanish', '<p>x</p>']
      );
      throw new Error('boom');
    })
  ).rejects.toThrow('boom');
  const [rows] = await pool.execute('SELECT id FROM mail_outbox WHERE to_email = ?', ['rollback@kitvault.test']);
  expect(rows).toHaveLength(0);
});

describe('config', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  function loadConfig() {
    let cfg;
    jest.isolateModules(() => {
      cfg = require('../src/config');
    });
    return cfg;
  }

  test('loads valid settings with a 32-byte data key', () => {
    const cfg = loadConfig();
    expect(Buffer.isBuffer(cfg.dataKey)).toBe(true);
    expect(cfg.dataKey).toHaveLength(32);
    expect(cfg.env).toBe('test');
    expect(cfg.db.database).toBe(process.env.DB_NAME_TEST);
  });

  test('config rejects short key', () => {
    process.env.DATA_ENCRYPTION_KEY = Buffer.alloc(16).toString('base64');
    expect(loadConfig).toThrow(/DATA_ENCRYPTION_KEY/);
  });

  test('config rejects short session secret', () => {
    process.env.SESSION_SECRET = 'too-short';
    expect(loadConfig).toThrow(/SESSION_SECRET/);
  });

  test('global rate limit defaults to the spec value 300 and can be raised by env', () => {
    delete process.env.GLOBAL_RATE_LIMIT;
    expect(loadConfig().globalRateLimit).toBe(300);
    process.env.GLOBAL_RATE_LIMIT = '5000';
    expect(loadConfig().globalRateLimit).toBe(5000);
    process.env.GLOBAL_RATE_LIMIT = '-1';
    expect(loadConfig).toThrow(/GLOBAL_RATE_LIMIT/);
  });

  test('config refuses to run tests against the main database', () => {
    process.env.DB_NAME_TEST = process.env.DB_NAME;
    expect(loadConfig).toThrow(/DB_NAME_TEST/);
  });
});
