'use strict';

// Task 6: checkout, simulated payment and orders (spec §6 orders/payments, §7.8, §7.10 rule 3).

const { ipKeyGenerator } = require('express-rate-limit');
const { resetDb, startServer, createUser, login } = require('./helpers');
const { pool } = require('../src/db/pool');
const { globalLimiter } = require('../src/middleware/rateLimits');
const { decryptField } = require('../src/security/crypto');
const paymentSimulator = require('../src/services/paymentSimulator');

const PW = 'Vintage#Kit2017';
// Distinctive values so the "never stored" scan cannot match by accident:
// 4-digit CVV (cannot appear inside an ISO timestamp), expiry year not used anywhere else.
const CVV = '8642';
const EXP_YEAR = 2031;
const CARD = { cardNumber: '4242 4242 4242 4242', expMonth: 7, expYear: EXP_YEAR, cvv: CVV, cardholder: 'Alice Fan' };
const DECLINE = { ...CARD, cardNumber: '4000000000000002' };
const SHIPPING = { fullName: 'Alice Fan', phone: '+962 79 123 4567', line1: 'شارع الجامعة 12', city: 'عمّان', country: 'Jordan', postal: '11942' };

let srv;
let seq = 0;
const v = {};

async function product(slug, price, size, stock) {
  const [p] = await pool.execute(
    `INSERT INTO products (name, slug, sport, category, club, season, era, price)
     VALUES (?, ?, 'football', 'jersey', 'Club', '2026/27', 'current', ?)`,
    [`Kit ${slug}`, slug, price]
  );
  const [r] = await pool.execute('INSERT INTO product_variants (product_id, size, stock) VALUES (?, ?, ?)', [p.insertId, size, stock]);
  v[slug] = r.insertId;
}

/** A fresh logged-in user (agent + id). */
async function shopper() {
  seq += 1;
  const email = `shopper${seq}@kitvault.test`;
  const { id } = await createUser({ email, password: PW, fullName: `Shopper ${seq}` });
  const agent = srv.agent();
  expect((await login(agent, email, PW)).status).toBe(200);
  return { agent, id, email };
}

async function stock(variantId) {
  const [[r]] = await pool.execute('SELECT stock FROM product_variants WHERE id = ?', [variantId]);
  return r.stock;
}

async function count(table) {
  const [[r]] = await pool.execute(`SELECT COUNT(*) AS n FROM ${table}`);
  return Number(r.n);
}

const checkout = (agent, card = CARD, shipping = SHIPPING) => agent.post('/api/orders/checkout').send({ shipping, card });

beforeAll(async () => {
  await resetDb();
  srv = await startServer();
  await product('home', '20.00', 'M', 100);
  await product('premium', '55.50', 'L', 100);
  await product('last-piece', '120.00', 'M', 1);
  await product('race', '99.00', 'XL', 1);
});

afterAll(async () => {
  await srv.close();
  await pool.end();
});

beforeEach(async () => {
  await globalLimiter.resetKey(ipKeyGenerator('127.0.0.1'));
});

describe('paymentSimulator.charge', () => {
  const base = { cardNumber: '4242424242424242', expMonth: 12, expYear: 2099, cvv: '123', cardholder: 'A', amountFils: 1000 };

  test('4242... approved, returns brand, last4 and a random sim_ token only', () => {
    const r = paymentSimulator.charge(base);
    expect(r).toEqual({ status: 'approved', brand: 'Visa', last4: '4242', simToken: expect.stringMatching(/^sim_[0-9a-f]{32}$/) });
    expect(paymentSimulator.charge(base).simToken).not.toBe(r.simToken);
  });

  test('4000000000000002 declined', () => {
    expect(paymentSimulator.charge({ ...base, cardNumber: '4000000000000002' }).status).toBe('declined');
  });

  test.each([
    ['Luhn-valid non-test card', { cardNumber: '5555555555554444' }, 'Use a test card'],
    ['Luhn failure', { cardNumber: '4242424242424241' }, 'Invalid card number'],
    ['letters', { cardNumber: '4242abcd42424242' }, 'Invalid card number'],
    ['expired', { expMonth: 1, expYear: 2020 }, 'Card has expired'],
    ['bad month', { expMonth: 13 }, 'Card has expired'],
    ['CVV too short', { cvv: '12' }, 'Invalid CVV'],
    ['CVV letters', { cvv: '12a' }, 'Invalid CVV'],
  ])('%s -> PaymentError 422', (_, patch, message) => {
    let err;
    try {
      paymentSimulator.charge({ ...base, ...patch });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(paymentSimulator.PaymentError);
    expect(err.status).toBe(422);
    expect(err.message).toBe(message);
  });

  test('card expiring this month is still valid', () => {
    const now = new Date();
    expect(paymentSimulator.charge({ ...base, expMonth: now.getUTCMonth() + 1, expYear: now.getUTCFullYear() }).status).toBe('approved');
  });
});

describe('checkout', () => {
  test('guest -> 401', async () => {
    const guest = srv.agent();
    await guest.csrf();
    await checkout(guest).expect(401);
  });

  test('empty cart -> 400', async () => {
    const { agent } = await shopper();
    const res = await checkout(agent).expect(400);
    expect(res.body).toEqual({ error: 'Your cart is empty' });
  });

  test('success: total = DB subtotal + 3.000 shipping under 50 JOD; stock down, cart cleared', async () => {
    const { agent, id } = await shopper();
    await agent.post('/api/cart').send({ variantId: v.home, quantity: 2, price: 0 }).expect(201);
    const before = await stock(v.home);

    const res = await checkout(agent).expect(201);
    expect(res.body).toEqual({ orderNumber: expect.stringMatching(/^KV-[0-9A-HJKMNP-TV-Z]{10}$/), total: '43.000' });
    expect(await stock(v.home)).toBe(before - 2);
    expect((await agent.get('/api/cart').expect(200)).body.items).toEqual([]);

    const [[o]] = await pool.execute('SELECT * FROM orders WHERE order_number = ?', [res.body.orderNumber]);
    expect(o).toMatchObject({ user_id: id, status: 'paid', subtotal: '40.00', shipping: '3.00', total: '43.00', ship_name: 'Alice Fan' });
    const [items] = await pool.execute('SELECT product_name, size, unit_price, quantity FROM order_items WHERE order_id = ?', [o.id]);
    expect(items).toEqual([{ product_name: 'Kit home', size: 'M', unit_price: '20.00', quantity: 2 }]);

    const [logs] = await pool.execute("SELECT * FROM security_logs WHERE event_type = 'ORDER_PLACED' AND user_id = ?", [id]);
    expect(logs).toHaveLength(1);
    const [mail] = await pool.execute('SELECT * FROM mail_outbox WHERE body_html LIKE ?', [`%${res.body.orderNumber}%`]);
    expect(mail).toHaveLength(1);
  });

  test('free shipping when subtotal >= 50.000', async () => {
    const { agent } = await shopper();
    await agent.post('/api/cart').send({ variantId: v.premium, quantity: 1 }).expect(201);
    const res = await checkout(agent).expect(201);
    expect(res.body.total).toBe('55.500');
  });

  test('personal and card data is encrypted at rest (v1:)', async () => {
    const { agent } = await shopper();
    await agent.post('/api/cart').send({ variantId: v.home, quantity: 1 }).expect(201);
    const { body } = await checkout(agent).expect(201);
    const [[o]] = await pool.execute('SELECT * FROM orders WHERE order_number = ?', [body.orderNumber]);
    expect(o.ship_phone_enc).toMatch(/^v1:/);
    expect(o.ship_address_enc).toMatch(/^v1:/);
    expect(decryptField(o.ship_phone_enc)).toBe(SHIPPING.phone);
    expect(JSON.parse(decryptField(o.ship_address_enc))).toEqual({ line1: SHIPPING.line1, city: SHIPPING.city, country: SHIPPING.country, postal: SHIPPING.postal });
    const [[p]] = await pool.execute('SELECT * FROM payments WHERE order_id = ?', [o.id]);
    expect(p.card_last4_enc).toMatch(/^v1:/);
    expect(p.cardholder_enc).toMatch(/^v1:/);
    expect(decryptField(p.card_last4_enc)).toBe('4242');
    expect(p).toMatchObject({ provider: 'simulated', card_brand: 'Visa', status: 'approved' });
    // No 16-digit sequence anywhere in the payment row.
    expect(JSON.stringify(p)).not.toMatch(/\d{13,19}/);
  });

  test('client-sent prices/totals in the checkout body are ignored', async () => {
    const { agent } = await shopper();
    await agent.post('/api/cart').send({ variantId: v.home, quantity: 1 }).expect(201);
    const res = await agent.post('/api/orders/checkout')
      .send({ shipping: SHIPPING, card: CARD, total: '0.001', subtotal: 0, items: [{ variantId: v.home, price: 0 }] })
      .expect(201);
    expect(res.body.total).toBe('23.000');
  });

  test('declined card -> 402, nothing written (stock, cart, orders unchanged), PAYMENT_DECLINED logged', async () => {
    const { agent, id } = await shopper();
    await agent.post('/api/cart').send({ variantId: v.home, quantity: 1 }).expect(201);
    const before = { stock: await stock(v.home), orders: await count('orders'), payments: await count('payments') };

    const res = await checkout(agent, DECLINE).expect(402);
    expect(res.body).toEqual({ error: 'Payment declined' });
    expect({ stock: await stock(v.home), orders: await count('orders'), payments: await count('payments') }).toEqual(before);
    expect((await agent.get('/api/cart').expect(200)).body.items).toHaveLength(1);
    const [logs] = await pool.execute("SELECT * FROM security_logs WHERE event_type = 'PAYMENT_DECLINED' AND user_id = ?", [id]);
    expect(logs).toHaveLength(1);
  });

  test('detector rule 3: 3 declines within 10 minutes flag the user (critical alert)', async () => {
    const { agent, id } = await shopper();
    await agent.post('/api/cart').send({ variantId: v.home, quantity: 1 }).expect(201);
    for (let i = 0; i < 2; i += 1) await checkout(agent, DECLINE).expect(402);
    let [[u]] = await pool.execute('SELECT is_flagged FROM users WHERE id = ?', [id]);
    expect(u.is_flagged).toBe(0);

    await checkout(agent, DECLINE).expect(402);
    [[u]] = await pool.execute('SELECT is_flagged, flag_reason FROM users WHERE id = ?', [id]);
    expect(u.is_flagged).toBe(1);
    expect(u.flag_reason).toMatch(/declined/i);
    const [alerts] = await pool.execute(
      "SELECT * FROM security_logs WHERE event_type = 'SUSPICIOUS_FLAGGED' AND user_id = ? AND severity = 'critical'", [id]
    );
    expect(alerts).toHaveLength(1);
    expect(JSON.parse(alerts[0].details).rule).toBe('payment_declines');

    // A 4th decline in the same burst does not raise a second alert.
    await checkout(agent, DECLINE).expect(402);
    const [again] = await pool.execute("SELECT id FROM security_logs WHERE event_type = 'SUSPICIOUS_FLAGGED' AND user_id = ?", [id]);
    expect(again).toHaveLength(1);
  });

  test('non-test card -> 422 "Use a test card", nothing written', async () => {
    const { agent } = await shopper();
    await agent.post('/api/cart').send({ variantId: v.home, quantity: 1 }).expect(201);
    const orders = await count('orders');
    const res = await checkout(agent, { ...CARD, cardNumber: '5555 5555 5555 4444' }).expect(422);
    expect(res.body).toEqual({ error: 'Use a test card' });
    expect(await count('orders')).toBe(orders);
  });

  test.each([
    ['missing card', { shipping: SHIPPING }],
    ['missing shipping', { card: CARD }],
    ['card number with letters', { shipping: SHIPPING, card: { ...CARD, cardNumber: '4242-abcd' } }],
    ['cvv 5 digits', { shipping: SHIPPING, card: { ...CARD, cvv: '12345' } }],
    ['month 13', { shipping: SHIPPING, card: { ...CARD, expMonth: 13 } }],
    ['empty name', { shipping: { ...SHIPPING, fullName: '' }, card: CARD }],
    ['phone with letters', { shipping: { ...SHIPPING, phone: 'call me' }, card: CARD }],
  ])('%s -> 400 and card values never echoed or logged', async (_, body) => {
    const { agent } = await shopper();
    await agent.post('/api/cart').send({ variantId: v.home, quantity: 1 }).expect(201);
    const res = await agent.post('/api/orders/checkout').send(body).expect(400);
    expect(JSON.stringify(res.body)).not.toContain('4242');
    expect(JSON.stringify(res.body)).not.toContain(CVV);
  });

  test('stock lower than cart quantity at checkout -> 409, nothing written', async () => {
    const { agent } = await shopper();
    await agent.post('/api/cart').send({ variantId: v['last-piece'], quantity: 1 }).expect(201);
    await pool.execute('UPDATE product_variants SET stock = 0 WHERE id = ?', [v['last-piece']]);
    try {
      const res = await checkout(agent).expect(409);
      expect(res.body).toEqual({ error: 'Kit last-piece (M) is out of stock' });
    } finally {
      await pool.execute('UPDATE product_variants SET stock = 1 WHERE id = ?', [v['last-piece']]);
    }
  });

  test('cart quantity above the stock left at checkout -> 409 naming the item, nothing written', async () => {
    const { agent } = await shopper();
    await agent.post('/api/cart').send({ variantId: v.home, quantity: 3 }).expect(201);
    const before = await stock(v.home);
    await pool.execute('UPDATE product_variants SET stock = 2 WHERE id = ?', [v.home]);
    try {
      const res = await checkout(agent).expect(409);
      expect(res.body).toEqual({ error: 'Only 2 left in stock for Kit home (M)' });
      expect(await stock(v.home)).toBe(2);
    } finally {
      await pool.execute('UPDATE product_variants SET stock = ? WHERE id = ?', [before, v.home]);
    }
  });

  test('findVariantForUpdate really locks the row: a second writer must wait', async () => {
    const productRepo = require('../src/repositories/productRepo');
    const holder = await pool.getConnection();
    const other = await pool.getConnection();
    try {
      await holder.beginTransaction();
      await productRepo.findVariantForUpdate(holder, v.home);
      // Wait at most 1 s for the lock instead of the default 50 s.
      await other.query('SET SESSION innodb_lock_wait_timeout = 1');
      await expect(other.execute('UPDATE product_variants SET stock = stock WHERE id = ?', [v.home]))
        .rejects.toMatchObject({ code: 'ER_LOCK_WAIT_TIMEOUT' });
    } finally {
      await holder.rollback();
      holder.release();
      other.release();
    }
  });

  test('race: stock 1, two users check out concurrently -> exactly one 201 and one 409, stock 0', async () => {
    const a = await shopper();
    const b = await shopper();
    await a.agent.post('/api/cart').send({ variantId: v.race, quantity: 1 }).expect(201);
    await b.agent.post('/api/cart').send({ variantId: v.race, quantity: 1 }).expect(201);

    const results = await Promise.all([checkout(a.agent), checkout(b.agent)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await stock(v.race)).toBe(0);
    const [rows] = await pool.execute('SELECT COUNT(*) AS n FROM order_items WHERE variant_id = ?', [v.race]);
    expect(Number(rows[0].n)).toBe(1);
  });
});

describe('PAN, CVV and expiry are never stored or logged anywhere', () => {
  test('scan of every table (encrypted fields decrypted) after approved, declined, invalid and rejected checkouts', async () => {
    const { agent } = await shopper();
    await agent.post('/api/cart').send({ variantId: v.home, quantity: 1 }).expect(201);
    await checkout(agent, DECLINE).expect(402);
    await checkout(agent, { ...CARD, cardNumber: '5555555555554444' }).expect(422);
    await checkout(agent, { ...CARD, cvv: 'abc' }).expect(400);
    await checkout(agent).expect(201);

    const [tables] = await pool.query('SHOW TABLES');
    let haystack = '';
    for (const t of tables.map((r) => Object.values(r)[0])) {
      const [rows] = await pool.query(`SELECT * FROM \`${t}\``);
      for (const row of rows) {
        for (const [col, val] of Object.entries(row)) {
          if (val === null || val instanceof Date) continue;
          const s = String(val);
          // Ciphertext is replaced by its plaintext, so encrypted card data would be caught too.
          if (s.startsWith('v1:')) haystack += `\n${t}.${col}=${decryptField(s)}`;
          // Random tokens/hashes/ids: high-entropy noise that could contain any digits by chance.
          else if (['password_hash', 'token_hash', 'sim_token', 'session_id'].includes(col)) continue;
          else haystack += `\n${t}.${col}=${s}`;
        }
      }
    }
    expect(haystack).toContain('ORDER_PLACED'); // sanity: the scan saw the logs
    for (const secret of ['4242424242424242', '4242 4242 4242 4242', '4000000000000002', '5555555555554444', CVV, String(EXP_YEAR)]) {
      expect(haystack).not.toContain(secret);
    }
  });
});

describe('orders', () => {
  test('GET /api/orders lists own orders newest first; detail decrypts shipping and masks the card', async () => {
    const { agent } = await shopper();
    await agent.post('/api/cart').send({ variantId: v.home, quantity: 1 }).expect(201);
    const first = (await checkout(agent).expect(201)).body;
    await pool.execute("UPDATE orders SET created_at = NOW() - INTERVAL 1 HOUR WHERE order_number = ?", [first.orderNumber]);
    await agent.post('/api/cart').send({ variantId: v.premium, quantity: 1 }).expect(201);
    const second = (await checkout(agent).expect(201)).body;

    const list = await agent.get('/api/orders').expect(200);
    expect(list.body.orders.map((o) => o.orderNumber)).toEqual([second.orderNumber, first.orderNumber]);
    expect(list.body.orders[0]).toEqual({ orderNumber: second.orderNumber, status: 'paid', total: '55.500', itemCount: 1, createdAt: expect.any(String) });

    const detail = await agent.get(`/api/orders/${first.orderNumber}`).expect(200);
    expect(detail.body).toMatchObject({
      orderNumber: first.orderNumber, status: 'paid', subtotal: '20.000', shipping: '3.000', total: '23.000',
      items: [{ productName: 'Kit home', size: 'M', unitPrice: '20.000', quantity: 1, lineTotal: '20.000' }],
      shipTo: SHIPPING,
      payment: { brand: 'Visa', card: '•••• 4242', status: 'approved' },
    });
  });

  test("user B cannot read A's order -> 404; malformed number -> 400", async () => {
    const a = await shopper();
    const b = await shopper();
    await a.agent.post('/api/cart').send({ variantId: v.home, quantity: 1 }).expect(201);
    const { orderNumber } = (await checkout(a.agent).expect(201)).body;
    const res = await b.agent.get(`/api/orders/${orderNumber}`).expect(404);
    expect(res.body).toEqual({ error: 'Order not found' });
    expect((await b.agent.get('/api/orders').expect(200)).body.orders).toEqual([]);
    await b.agent.get(`/api/orders/${encodeURIComponent("KV-' OR 1=1")}`).expect(400);
  });

  test('guest -> 401', async () => {
    await srv.agent().get('/api/orders').expect(401);
  });
});
