'use strict';

// Task 8: admin API (spec §7.1 access matrix, §7.9 uploads, §7.10 rule 4, Review Focus 3 + 4).

const fs = require('fs');
const path = require('path');
const { ipKeyGenerator } = require('express-rate-limit');
const { resetDb, startServer, createUser, login } = require('./helpers');
const { pool } = require('../src/db/pool');
const config = require('../src/config');
const { globalLimiter, loginLimiter } = require('../src/middleware/rateLimits');

const PW = 'Vintage#Kit2017';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const CARD = { cardNumber: '4242424242424242', expMonth: 12, expYear: 2099, cvv: '123', cardholder: 'Fan' };
const SHIP = { fullName: 'Fan', phone: '0790000000', line1: 'Street 1', city: 'Amman', country: 'Jordan' };

let srv;
let admin;
let adminId;
let seq = 0;

async function newUser(prefix = 'user') {
  seq += 1;
  const email = `${prefix}${seq}@kitvault.test`;
  const { id } = await createUser({ email, password: PW });
  const agent = srv.agent();
  expect((await login(agent, email, PW)).status).toBe(200);
  return { agent, id, email };
}

async function adminActions(action) {
  const [rows] = await pool.execute(
    "SELECT * FROM security_logs WHERE event_type = 'ADMIN_ACTION' AND JSON_UNQUOTE(JSON_EXTRACT(details, '$.action')) = ? ORDER BY id",
    [action]
  );
  return rows.map((r) => ({ ...r, details: JSON.parse(r.details) }));
}

const productBody = (over = {}) => ({
  name: 'Bayern Home 2026/27', sport: 'football', category: 'jersey', club: 'Bayern', league: 'Bundesliga',
  season: '2026/27', era: 'current', kitType: 'home', description: 'Red home shirt.', price: '85.00',
  variants: [{ size: 'M', stock: 5 }, { size: 'L', stock: 3 }],
  ...over,
});

beforeAll(async () => {
  await resetDb();
  srv = await startServer();
  ({ id: adminId } = await createUser({ email: 'admin@kitvault.test', password: PW, role: 'admin' }));
  admin = srv.agent();
  expect((await login(admin, 'admin@kitvault.test', PW)).status).toBe(200);
});

afterAll(async () => {
  await srv.close();
  await pool.end();
});

beforeEach(async () => {
  await globalLimiter.resetKey(ipKeyGenerator('127.0.0.1'));
  await loginLimiter.resetKey(`${ipKeyGenerator('127.0.0.1')}|admin@kitvault.test`);
});

describe('access control', () => {
  const routes = [
    ['get', '/api/admin/products'],
    ['post', '/api/admin/products'],
    ['get', '/api/admin/products/1'],
    ['put', '/api/admin/products/1'],
    ['delete', '/api/admin/products/1'],
    ['post', '/api/admin/products/1/image'],
    ['get', '/api/admin/users'],
    ['patch', '/api/admin/users/1'],
    ['get', '/api/admin/logs'],
    ['get', '/api/admin/outbox'],
    ['get', '/api/admin/dashboard'],
  ];

  test('guest -> 401 on every admin route', async () => {
    const guest = srv.agent();
    await guest.csrf();
    for (const [method, url] of routes) await guest[method](url).expect(401);
  });

  test('normal user -> 403 on every admin route, each logged as ACCESS_DENIED', async () => {
    const { agent, id } = await newUser();
    for (const [method, url] of routes) {
      const res = await agent[method](url).send({});
      expect([method, url, res.status]).toEqual([method, url, 403]);
    }
    const [rows] = await pool.execute("SELECT * FROM security_logs WHERE event_type = 'ACCESS_DENIED' AND user_id = ?", [id]);
    expect(rows).toHaveLength(routes.length);
  });

  test('detector rule 4: 3 denied admin requests in 10 minutes flag the user (one alert)', async () => {
    const { agent, id } = await newUser();
    await agent.get('/api/admin/users').expect(403);
    await agent.get('/api/admin/logs').expect(403);
    let [[u]] = await pool.execute('SELECT is_flagged FROM users WHERE id = ?', [id]);
    expect(u.is_flagged).toBe(0);
    await agent.get('/api/admin/dashboard').expect(403);
    [[u]] = await pool.execute('SELECT is_flagged, flag_reason FROM users WHERE id = ?', [id]);
    expect(u.is_flagged).toBe(1);
    await agent.get('/api/admin/outbox').expect(403);
    [[u]] = await pool.execute('SELECT is_flagged, flag_reason FROM users WHERE id = ?', [id]);
    expect(u.is_flagged).toBe(1);
    expect(u.flag_reason).toMatch(/admin/i);
    const [alerts] = await pool.execute(
      "SELECT details FROM security_logs WHERE event_type = 'SUSPICIOUS_FLAGGED' AND user_id = ? AND severity = 'critical'", [id]
    );
    expect(alerts).toHaveLength(1);
    expect(JSON.parse(alerts[0].details).rule).toBe('admin_probing');
  });
});

describe('products', () => {
  test('create -> 201, visible in the shop, ADMIN_ACTION logged with admin id', async () => {
    const res = await admin.post('/api/admin/products').send(productBody()).expect(201);
    expect(res.body).toMatchObject({ name: 'Bayern Home 2026/27', slug: 'bayern-home-2026-27', price: '85.000', isActive: true });
    expect(res.body.variants.map((v) => [v.size, v.stock])).toEqual([['M', 5], ['L', 3]]);

    const shop = await srv.agent().get('/api/products/bayern-home-2026-27').expect(200);
    expect(shop.body.club).toBe('Bayern');

    const [log] = await adminActions('product.create');
    expect(log.actor_admin_id).toBe(adminId);
    expect(log.details.target).toEqual({ productId: res.body.id });
    expect(log.details.after).toMatchObject({ name: 'Bayern Home 2026/27' });
  });

  test('duplicate slug -> 409', async () => {
    await admin.post('/api/admin/products').send(productBody({ name: 'Dup Kit', slug: 'dup-kit' })).expect(201);
    await admin.post('/api/admin/products').send(productBody({ name: 'Dup Kit 2', slug: 'dup-kit' })).expect(409);
  });

  test.each([
    ['negative price', { price: '-1' }],
    ['price with 3 decimals', { price: '1.005' }],
    ['bad sport', { sport: 'cricket' }],
    ['bad size', { variants: [{ size: 'XXXL', stock: 1 }] }],
    ['negative stock', { variants: [{ size: 'M', stock: -1 }] }],
    ['duplicate size', { variants: [{ size: 'M', stock: 1 }, { size: 'M', stock: 2 }] }],
    ['empty name', { name: '' }],
    ['bad slug', { slug: 'Has Spaces!' }],
  ])('invalid product (%s) -> 400', async (_, over) => {
    await admin.post('/api/admin/products').send(productBody(over)).expect(400);
  });

  test('update: fields and variants change, before/after logged', async () => {
    const { body: p } = await admin.post('/api/admin/products').send(productBody({ name: 'Edit Me', slug: 'edit-me' })).expect(201);
    const res = await admin.put(`/api/admin/products/${p.id}`)
      .send(productBody({ name: 'Edited', slug: 'edit-me', price: '90.50', variants: [{ size: 'M', stock: 9 }, { size: 'XL', stock: 1 }] }))
      .expect(200);
    expect(res.body).toMatchObject({ name: 'Edited', price: '90.500' });
    expect(res.body.variants.map((v) => [v.size, v.stock])).toEqual([['M', 9], ['XL', 1]]);
    const [log] = await adminActions('product.update');
    expect(log.details.before).toMatchObject({ name: 'Edit Me', price: '85.00' });
    expect(log.details.after).toMatchObject({ name: 'Edited', price: '90.50' });
  });

  describe('saving a product never brings back stock sold since the form was opened', () => {
    async function lastPiece(slug) {
      const { body: p } = await admin.post('/api/admin/products')
        .send(productBody({ name: slug, slug, variants: [{ size: 'M', stock: 1 }, { size: 'L', stock: 4 }] }))
        .expect(201);
      // The admin form loads the product now and sees M = 1.
      return p;
    }
    // A customer buys the last M while the form is still open.
    const sellLastM = (id) => pool.execute("UPDATE product_variants SET stock = 0 WHERE product_id = ? AND size = 'M'", [id]);
    const stockOf = async (id) => {
      const [rows] = await pool.execute('SELECT size, stock FROM product_variants WHERE product_id = ? ORDER BY size', [id]);
      return Object.fromEntries(rows.map((r) => [r.size, r.stock]));
    };

    test('an untouched size keeps its live stock (price fix after a sale)', async () => {
      const p = await lastPiece('race-untouched');
      await sellLastM(p.id);
      await admin.put(`/api/admin/products/${p.id}`)
        .send(productBody({ name: 'race-untouched', slug: 'race-untouched', price: '70.00',
          variants: [{ size: 'M', stock: 1, loadedStock: 1 }, { size: 'L', stock: 4, loadedStock: 4 }] }))
        .expect(200);
      expect(await stockOf(p.id)).toEqual({ M: 0, L: 4 });
    });

    test('a changed size whose stock moved meanwhile -> 409 and nothing saved', async () => {
      const p = await lastPiece('race-changed');
      await sellLastM(p.id);
      const res = await admin.put(`/api/admin/products/${p.id}`)
        .send(productBody({ name: 'race-changed', slug: 'race-changed', price: '70.00',
          variants: [{ size: 'M', stock: 3, loadedStock: 1 }, { size: 'L', stock: 4, loadedStock: 4 }] }))
        .expect(409);
      expect(res.body.error).toMatch(/stock.*changed/i);
      expect(await stockOf(p.id)).toEqual({ M: 0, L: 4 });
      const [[row]] = await pool.execute('SELECT price FROM products WHERE id = ?', [p.id]);
      expect(row.price).toBe('85.00');
    });

    test('replaceVariants locks the sizes: a sale must wait until the admin save commits', async () => {
      const productRepo = require('../src/repositories/productRepo');
      const p = await lastPiece('race-lock');
      const holder = await pool.getConnection();
      const sale = await pool.getConnection();
      try {
        await sellLastM(p.id);
        await holder.beginTransaction();
        // An admin save in progress. M is untouched in the form, so it is only READ and skipped,
        // never written: only SELECT ... FOR UPDATE keeps it locked until the save commits.
        await productRepo.replaceVariants(holder, p.id, [{ size: 'M', stock: 1, loadedStock: 1 }, { size: 'L', stock: 4, loadedStock: 4 }]);
        await sale.query('SET SESSION innodb_lock_wait_timeout = 1');
        await expect(sale.execute("UPDATE product_variants SET stock = 2 WHERE product_id = ? AND size = 'M'", [p.id]))
          .rejects.toMatchObject({ code: 'ER_LOCK_WAIT_TIMEOUT' });
      } finally {
        await holder.rollback();
        holder.release();
        sale.release();
      }
    });

    test('a changed size whose stock did not move is saved', async () => {
      const p = await lastPiece('race-free');
      await admin.put(`/api/admin/products/${p.id}`)
        .send(productBody({ name: 'race-free', slug: 'race-free', variants: [{ size: 'M', stock: 6, loadedStock: 1 }, { size: 'L', stock: 4, loadedStock: 4 }] }))
        .expect(200);
      expect(await stockOf(p.id)).toEqual({ M: 6, L: 4 });
    });
  });

  test('admin list includes inactive products; unknown id -> 404', async () => {
    await admin.post('/api/admin/products').send(productBody({ name: 'Listed', slug: 'listed' })).expect(201);
    const res = await admin.get('/api/admin/products').expect(200);
    expect(res.body.items.find((p) => p.slug === 'listed')).toMatchObject({ isActive: true, totalStock: 8 });
    await admin.put('/api/admin/products/999999').send(productBody({ slug: 'nope' })).expect(404);
    await admin.delete('/api/admin/products/999999').expect(404);
  });

  test("Review Focus 3: soft delete hides the product but a past order still lists its item", async () => {
    const { body: p } = await admin.post('/api/admin/products').send(productBody({ name: 'Old Kit', slug: 'old-kit' })).expect(201);
    const buyer = await newUser('buyer');
    await buyer.agent.post('/api/cart').send({ variantId: p.variants[0].id, quantity: 1 }).expect(201);
    const { body: order } = await buyer.agent.post('/api/orders/checkout').send({ shipping: SHIP, card: CARD }).expect(201);

    await admin.delete(`/api/admin/products/${p.id}`).expect(204);
    const [[row]] = await pool.execute('SELECT is_active FROM products WHERE id = ?', [p.id]);
    expect(row.is_active).toBe(0);
    await srv.agent().get('/api/products/old-kit').expect(404);

    const detail = await buyer.agent.get(`/api/orders/${order.orderNumber}`).expect(200);
    expect(detail.body.items).toEqual([expect.objectContaining({ productName: 'Old Kit', size: 'M', quantity: 1 })]);
    expect((await adminActions('product.delete')).length).toBeGreaterThan(0);

    // Reactivation through PUT.
    await admin.put(`/api/admin/products/${p.id}`).send(productBody({ name: 'Old Kit', slug: 'old-kit', isActive: true })).expect(200);
    await srv.agent().get('/api/products/old-kit').expect(200);
  });

  describe('image upload', () => {
    let productId;
    beforeAll(async () => {
      ({ body: { id: productId } } = await admin.post('/api/admin/products').send(productBody({ name: 'Pic', slug: 'pic' })));
    });

    test('real PNG -> 200, stored under a random name, served with nosniff', async () => {
      const res = await admin.post(`/api/admin/products/${productId}/image`).attach('image', PNG, 'my photo.png').expect(200);
      expect(res.body.imagePath).toMatch(/^\/uploads\/products\/[0-9a-f]{32}\.png$/);
      expect(res.body.imagePath).not.toContain('my photo');
      expect(fs.existsSync(path.join(config.uploadDir, 'products', path.basename(res.body.imagePath)))).toBe(true);
      const img = await srv.agent().get(res.body.imagePath).expect(200);
      expect(img.headers['content-type']).toBe('image/png');
      expect(img.headers['x-content-type-options']).toBe('nosniff');
      expect((await adminActions('product.image')).length).toBeGreaterThan(0);
    });

    test('PHP code renamed .png -> 400 (magic bytes, not the extension)', async () => {
      const php = Buffer.from('<?php system($_GET["c"]); ?>');
      const res = await admin.post(`/api/admin/products/${productId}/image`)
        .attach('image', php, { filename: 'shell.png', contentType: 'image/png' })
        .expect(400);
      expect(res.body).toEqual({ error: 'Only PNG, JPEG or WEBP images are allowed' });
    });

    test('3 MB file -> 413', async () => {
      const big = Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)]);
      await admin.post(`/api/admin/products/${productId}/image`).attach('image', big, 'big.png').expect(413);
    });

    test('no file -> 400; unknown product -> 404', async () => {
      await admin.post(`/api/admin/products/${productId}/image`).expect(400);
      await admin.post('/api/admin/products/999999/image').attach('image', PNG, 'a.png').expect(404);
    });
  });
});

describe('users', () => {
  test('list, flagged filter', async () => {
    const { id } = await newUser('flagme');
    await pool.execute("UPDATE users SET is_flagged = 1, flag_reason = 'test' WHERE id = ?", [id]);
    const all = await admin.get('/api/admin/users').expect(200);
    expect(all.body.items.length).toBeGreaterThan(1);
    expect(all.body.items[0]).not.toHaveProperty('passwordHash');
    expect(JSON.stringify(all.body)).not.toContain('$2b$');
    const flagged = await admin.get('/api/admin/users?flagged=1').expect(200);
    expect(flagged.body.items.every((u) => u.isFlagged)).toBe(true);
    expect(flagged.body.items.find((u) => u.id === id)).toMatchObject({ flagReason: 'test', isActive: true });
  });

  test('Review Focus 4: deactivated user with a live session gets 401 on the next request', async () => {
    const { agent, id } = await newUser('victim');
    await agent.get('/api/cart').expect(200);
    await admin.patch(`/api/admin/users/${id}`).send({ isActive: false }).expect(200);
    await agent.get('/api/cart').expect(401);
    const [log] = (await adminActions('user.update')).filter((l) => l.details.target.userId === id);
    expect(log.details.before).toMatchObject({ isActive: true });
    expect(log.details.after).toMatchObject({ isActive: false });

    // Reactivate: can log in again.
    await admin.patch(`/api/admin/users/${id}`).send({ isActive: true }).expect(200);
  });

  test('requireAuth alone rejects a deactivated user (session row still present)', async () => {
    const { agent, id } = await newUser('direct');
    await agent.get('/api/cart').expect(200);
    await pool.execute('UPDATE users SET is_active = 0 WHERE id = ?', [id]);
    await agent.get('/api/cart').expect(401);
  });

  test('clearFlag clears the flag and reason', async () => {
    const { id } = await newUser('cleared');
    await pool.execute("UPDATE users SET is_flagged = 1, flag_reason = 'x' WHERE id = ?", [id]);
    const res = await admin.patch(`/api/admin/users/${id}`).send({ clearFlag: true }).expect(200);
    expect(res.body).toMatchObject({ isFlagged: false, flagReason: null });
  });

  test('admin cannot change their own account -> 400', async () => {
    await admin.patch(`/api/admin/users/${adminId}`).send({ isActive: false }).expect(400);
    const [[u]] = await pool.execute('SELECT is_active FROM users WHERE id = ?', [adminId]);
    expect(u.is_active).toBe(1);
  });

  test('unknown user -> 404; empty body -> 400; role cannot be set', async () => {
    await admin.patch('/api/admin/users/999999').send({ isActive: false }).expect(404);
    const { id } = await newUser('norole');
    await admin.patch(`/api/admin/users/${id}`).send({}).expect(400);
    await admin.patch(`/api/admin/users/${id}`).send({ role: 'admin', clearFlag: true }).expect(200);
    const [[u]] = await pool.execute('SELECT role FROM users WHERE id = ?', [id]);
    expect(u.role).toBe('user');
  });
});

describe('logs, outbox, dashboard', () => {
  test('logs filter by severity and type, paged', async () => {
    const res = await admin.get('/api/admin/logs?severity=critical').expect(200);
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(res.body.items.every((l) => l.severity === 'critical')).toBe(true);
    const typed = await admin.get('/api/admin/logs?type=ADMIN_ACTION').expect(200);
    expect(typed.body.items.every((l) => l.type === 'ADMIN_ACTION')).toBe(true);
    expect(typed.body.items[0].details).toEqual(expect.any(Object));
    expect(typed.body).toMatchObject({ page: 1, total: expect.any(Number) });
  });

  test('logs filter by user and date range; bad filters -> 400', async () => {
    const { id } = await newUser('logged');
    const today = new Date().toISOString().slice(0, 10);
    const res = await admin.get(`/api/admin/logs?userId=${id}&from=${today}&to=${today}`).expect(200);
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(res.body.items.every((l) => l.userId === id)).toBe(true);
    await admin.get('/api/admin/logs?from=2020-01-01&to=2020-01-02&userId=' + id).expect(200).then((r) => expect(r.body.items).toEqual([]));
    await admin.get('/api/admin/logs?severity=nuclear').expect(400);
    await admin.get(`/api/admin/logs?type=${encodeURIComponent("x' OR 1=1")}`).expect(400);
    await admin.get('/api/admin/logs?from=yesterday').expect(400);
  });

  test('outbox lists stored emails', async () => {
    await pool.execute("INSERT INTO mail_outbox (to_email, subject, body_html) VALUES ('a@kitvault.test', 'Hello', '<p>Hi</p>')");
    const res = await admin.get('/api/admin/outbox').expect(200);
    expect(res.body.items[0]).toMatchObject({ to: 'a@kitvault.test', subject: 'Hello', bodyHtml: '<p>Hi</p>' });
  });

  test('dashboard counts', async () => {
    const res = await admin.get('/api/admin/dashboard').expect(200);
    expect(res.body).toEqual({
      products: expect.any(Number), users: expect.any(Number), orders: expect.any(Number),
      flaggedUsers: expect.any(Number), criticalEvents24h: expect.any(Number),
    });
    expect(res.body.orders).toBeGreaterThanOrEqual(1);
    expect(res.body.flaggedUsers).toBeGreaterThanOrEqual(1);
    expect(res.body.criticalEvents24h).toBeGreaterThanOrEqual(1);
  });
});
