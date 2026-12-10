'use strict';

// Task 5: server-side cart (spec §6 cart_items, §7.1 ownership, §7.8 server-side prices,
// Review Focus 5: quantity above stock -> 409, never a silent cap).

const { ipKeyGenerator } = require('express-rate-limit');
const { resetDb, startServer, createUser, login } = require('./helpers');
const { pool } = require('../src/db/pool');
const { globalLimiter, loginLimiter } = require('../src/middleware/rateLimits');

const PW = 'Vintage#Kit2017';
let srv;
let alice; // agent
let bob; // agent
const v = {}; // variant ids

async function product(slug, price, variants, active = 1) {
  const [p] = await pool.execute(
    `INSERT INTO products (name, slug, sport, category, club, season, era, price, is_active)
     VALUES (?, ?, 'football', 'jersey', 'Club', '2026/27', 'current', ?, ?)`,
    [`Kit ${slug}`, slug, price, active]
  );
  for (const [size, stock] of variants) {
    const [r] = await pool.execute('INSERT INTO product_variants (product_id, size, stock) VALUES (?, ?, ?)', [p.insertId, size, stock]);
    v[`${slug}:${size}`] = r.insertId;
  }
}

async function cartRows(userId) {
  const [rows] = await pool.execute('SELECT id, variant_id, quantity FROM cart_items WHERE user_id = ? ORDER BY id', [userId]);
  return rows;
}

let aliceId;
let bobId;

beforeAll(async () => {
  await resetDb();
  srv = await startServer();
  ({ id: aliceId } = await createUser({ email: 'alice@kitvault.test', password: PW }));
  ({ id: bobId } = await createUser({ email: 'bob@kitvault.test', password: PW }));
  await product('home', '79.00', [['M', 10], ['L', 20]]);
  await product('retro', '120.50', [['M', 1]]); // vintage: one piece left
  await product('empty', '30.00', [['S', 0]]);
  await product('gone', '50.00', [['M', 5]], 0); // soft-deleted
  alice = srv.agent();
  bob = srv.agent();
  expect((await login(alice, 'alice@kitvault.test', PW)).status).toBe(200);
  expect((await login(bob, 'bob@kitvault.test', PW)).status).toBe(200);
});

afterAll(async () => {
  await srv.close();
  await pool.end();
});

beforeEach(async () => {
  await pool.execute('DELETE FROM cart_items');
  await globalLimiter.resetKey(ipKeyGenerator('127.0.0.1'));
  await loginLimiter.resetKey(`${ipKeyGenerator('127.0.0.1')}|alice@kitvault.test`);
});

describe('guests', () => {
  test.each([
    ['get', '/api/cart'],
    ['post', '/api/cart'],
    ['patch', '/api/cart/1'],
    ['delete', '/api/cart/1'],
  ])('%s %s -> 401', async (method, url) => {
    const guest = srv.agent();
    await guest.csrf();
    await guest[method](url).send({ variantId: 1, quantity: 1 }).expect(401);
  });
});

describe('happy path', () => {
  test('empty cart', async () => {
    const res = await alice.get('/api/cart').expect(200);
    expect(res.body).toEqual({ items: [], subtotal: '0.000' });
  });

  test('add, view, update, remove', async () => {
    const add = await alice.post('/api/cart').send({ variantId: v['home:M'], quantity: 2 }).expect(201);
    expect(add.body.items).toHaveLength(1);

    const res = await alice.get('/api/cart').expect(200);
    const [item] = res.body.items;
    expect(item).toEqual({
      id: expect.any(Number), variantId: v['home:M'], productName: 'Kit home', size: 'M',
      unitPrice: '79.000', quantity: 2, lineTotal: '158.000', stock: 10,
    });
    expect(res.body.subtotal).toBe('158.000');

    await alice.post('/api/cart').send({ variantId: v['retro:M'], quantity: 1 }).expect(201);
    expect((await alice.get('/api/cart').expect(200)).body.subtotal).toBe('278.500');

    const upd = await alice.patch(`/api/cart/${item.id}`).send({ quantity: 5 }).expect(200);
    expect(upd.body.items.find((i) => i.id === item.id).quantity).toBe(5);
    expect(upd.body.subtotal).toBe('515.500');

    await alice.delete(`/api/cart/${item.id}`).expect(204);
    const after = await alice.get('/api/cart').expect(200);
    expect(after.body.items.map((i) => i.variantId)).toEqual([v['retro:M']]);
  });

  test('adding the same variant again increments the existing line', async () => {
    await alice.post('/api/cart').send({ variantId: v['home:L'], quantity: 3 }).expect(201);
    await alice.post('/api/cart').send({ variantId: v['home:L'], quantity: 4 }).expect(201);
    expect(await cartRows(aliceId)).toEqual([{ id: expect.any(Number), variant_id: v['home:L'], quantity: 7 }]);
  });
});

describe('price tampering', () => {
  test('price/unitPrice/subtotal in the body are ignored: totals come from the DB', async () => {
    await alice.post('/api/cart')
      .send({ variantId: v['home:M'], quantity: 1, price: 0, unitPrice: '0.001', subtotal: 0 })
      .expect(201);
    const res = await alice.get('/api/cart').expect(200);
    expect(res.body.items[0].unitPrice).toBe('79.000');
    expect(res.body.subtotal).toBe('79.000');
  });

  test('a price changed in the DB shows up in the cart (no stored price)', async () => {
    await alice.post('/api/cart').send({ variantId: v['home:M'], quantity: 1 }).expect(201);
    await pool.execute("UPDATE products SET price = '81.25' WHERE slug = 'home'");
    try {
      expect((await alice.get('/api/cart').expect(200)).body.subtotal).toBe('81.250');
    } finally {
      await pool.execute("UPDATE products SET price = '79.00' WHERE slug = 'home'");
    }
  });
});

describe('ownership (IDOR)', () => {
  test("Bob cannot PATCH or DELETE Alice's item: 404 and the item is unchanged", async () => {
    await alice.post('/api/cart').send({ variantId: v['home:M'], quantity: 2 }).expect(201);
    const [item] = await cartRows(aliceId);

    const p = await bob.patch(`/api/cart/${item.id}`).send({ quantity: 9 }).expect(404);
    expect(p.body).toEqual({ error: 'Cart item not found' });
    await bob.delete(`/api/cart/${item.id}`).expect(404);

    expect(await cartRows(aliceId)).toEqual([item]);
    expect((await bob.get('/api/cart').expect(200)).body.items).toEqual([]);
  });

  test('a cart line can never be created for another user via the body', async () => {
    await bob.post('/api/cart').send({ variantId: v['home:M'], quantity: 1, userId: aliceId }).expect(201);
    expect(await cartRows(aliceId)).toEqual([]);
    expect(await cartRows(bobId)).toHaveLength(1);
  });
});

describe('ownership: each repository layer on its own (defence in depth)', () => {
  const cartRepo = require('../src/repositories/cartRepo');

  test("findOwnedLine and setQuantity refuse another user's line", async () => {
    await alice.post('/api/cart').send({ variantId: v['home:M'], quantity: 2 }).expect(201);
    const [item] = await cartRows(aliceId);
    expect(await cartRepo.findOwnedLine(pool, bobId, item.id)).toBeNull();
    expect(await cartRepo.setQuantity(pool, bobId, item.id, 9)).toBe(false);
    expect(await cartRepo.findLineForUpdate(pool, bobId, v['home:M'])).toBeNull();
    expect(await cartRows(aliceId)).toEqual([item]);
  });
});

describe('stock and quantity rules', () => {
  test('Review Focus 5: stock 1, add 2 -> 409 "Only 1 left in stock", nothing written', async () => {
    const res = await alice.post('/api/cart').send({ variantId: v['retro:M'], quantity: 2 }).expect(409);
    expect(res.body).toEqual({ error: 'Only 1 left in stock' });
    expect(await cartRows(aliceId)).toEqual([]);
  });

  test('incrementing past stock -> 409 and the line keeps its old quantity', async () => {
    await alice.post('/api/cart').send({ variantId: v['home:M'], quantity: 6 }).expect(201);
    const res = await alice.post('/api/cart').send({ variantId: v['home:M'], quantity: 5 }).expect(409);
    expect(res.body).toEqual({ error: 'Only 10 left in stock' });
    expect((await cartRows(aliceId))[0].quantity).toBe(6);
  });

  test('incrementing past 10 per line -> 409 even with enough stock', async () => {
    await alice.post('/api/cart').send({ variantId: v['home:L'], quantity: 8 }).expect(201);
    const res = await alice.post('/api/cart').send({ variantId: v['home:L'], quantity: 3 }).expect(409);
    expect(res.body).toEqual({ error: 'Maximum 10 per item' });
    expect((await cartRows(aliceId))[0].quantity).toBe(8);
  });

  test('PATCH above stock -> 409 and unchanged', async () => {
    await alice.post('/api/cart').send({ variantId: v['retro:M'], quantity: 1 }).expect(201);
    const [item] = await cartRows(aliceId);
    const res = await alice.patch(`/api/cart/${item.id}`).send({ quantity: 2 }).expect(409);
    expect(res.body).toEqual({ error: 'Only 1 left in stock' });
    expect((await cartRows(aliceId))[0].quantity).toBe(1);
  });

  test('out-of-stock variant -> 409', async () => {
    const res = await alice.post('/api/cart').send({ variantId: v['empty:S'], quantity: 1 }).expect(409);
    expect(res.body).toEqual({ error: 'Out of stock' });
  });

  test('inactive product or unknown variant -> 404', async () => {
    await alice.post('/api/cart').send({ variantId: v['gone:M'], quantity: 1 }).expect(404);
    await alice.post('/api/cart').send({ variantId: 999999, quantity: 1 }).expect(404);
    expect(await cartRows(aliceId)).toEqual([]);
  });

  test('items of a product deactivated later are hidden and not counted', async () => {
    await alice.post('/api/cart').send({ variantId: v['home:M'], quantity: 1 }).expect(201);
    await pool.execute("UPDATE products SET is_active = 0 WHERE slug = 'home'");
    try {
      expect((await alice.get('/api/cart').expect(200)).body).toEqual({ items: [], subtotal: '0.000' });
    } finally {
      await pool.execute("UPDATE products SET is_active = 1 WHERE slug = 'home'");
    }
  });

  test.each([[0], [11], [-1], [1.5], ['2'], [null]])('quantity %p -> 400', async (quantity) => {
    await alice.post('/api/cart').send({ variantId: v['home:M'], quantity }).expect(400);
  });

  test('PATCH quantity 0 or 11 -> 400', async () => {
    await alice.post('/api/cart').send({ variantId: v['home:M'], quantity: 1 }).expect(201);
    const [item] = await cartRows(aliceId);
    await alice.patch(`/api/cart/${item.id}`).send({ quantity: 0 }).expect(400);
    await alice.patch(`/api/cart/${item.id}`).send({ quantity: 11 }).expect(400);
  });

  test('bad ids -> 400', async () => {
    await alice.post('/api/cart').send({ variantId: 'abc', quantity: 1 }).expect(400);
    await alice.patch('/api/cart/abc').send({ quantity: 1 }).expect(400);
    await alice.delete('/api/cart/1%20OR%201=1').expect(400);
  });
});

describe('CSRF', () => {
  test('POST without the CSRF token -> 403', async () => {
    const res = await alice.post('/api/cart').set('X-CSRF-Token', '').send({ variantId: v['home:M'], quantity: 1 });
    expect(res.status).toBe(403);
    alice.set('X-CSRF-Token', alice.csrfToken);
  });
});
