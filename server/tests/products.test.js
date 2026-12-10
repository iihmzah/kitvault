'use strict';

// Task 4: public product catalogue (spec §7.5: validated input, prepared statements,
// allow-listed sort, literal search; only active products are visible).

const { resetDb, startServer } = require('./helpers');
const { pool, withTransaction } = require('../src/db/pool');
const { globalLimiter } = require('../src/middleware/rateLimits');
const { ipKeyGenerator } = require('express-rate-limit');

let srv;
let api;
const ids = {};

/** Inserts a product with its variants; created_at spaced so "newest" order is deterministic. */
async function addProduct(p, variants, minutesAgo) {
  const [r] = await pool.execute(
    `INSERT INTO products (name, slug, sport, category, club, season, era, kit_type, price, image_path, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW() - INTERVAL ? MINUTE)`,
    [p.name, p.slug, p.sport, p.category, p.club, p.season, p.era, p.kitType || 'home', p.price,
      `/uploads/seed/${p.slug}.svg`, p.active === false ? 0 : 1, minutesAgo]
  );
  for (const [size, stock] of variants) {
    const [v] = await pool.execute('INSERT INTO product_variants (product_id, size, stock) VALUES (?, ?, ?)', [r.insertId, size, stock]);
    ids[`${p.slug}:${size}`] = v.insertId;
  }
  ids[p.slug] = r.insertId;
}

beforeAll(async () => {
  await resetDb();
  srv = await startServer();
  api = srv.agent();
  // Fixture catalogue (newest first: rm-26 is 1 minute old, ...).
  await addProduct({ name: 'Real Madrid Home 2026/27', slug: 'rm-26', sport: 'football', category: 'jersey', club: 'Real Madrid', season: '2026/27', era: 'current', price: '79.00' }, [['M', 10], ['L', 0]], 1);
  await addProduct({ name: 'Real Madrid Home 2017/18', slug: 'rm-17', sport: 'football', category: 'jersey', club: 'Real Madrid', season: '2017/18', era: 'vintage', price: '120.00' }, [['M', 1]], 2);
  await addProduct({ name: 'Lakers Icon 1998', slug: 'lakers-98', sport: 'basketball', category: 'jersey', club: 'Lakers', season: '1998/99', era: 'vintage', price: '95.50' }, [['L', 0], ['XL', 0]], 3);
  await addProduct({ name: '100% Wool Scarf', slug: 'scarf', sport: 'football', category: 'scarf', club: 'Al-Faisaly', season: '2026/27', era: 'current', price: '15.00', kitType: 'other' }, [['ONE', 5]], 4);
  await addProduct({ name: 'Training_Top', slug: 'training-top', sport: 'football', category: 'jersey', club: 'Barcelona', season: '2025/26', era: 'current', price: '45.00' }, [['S', 3]], 5);
  await addProduct({ name: 'Bang! Retro Tee', slug: 'bang-tee', sport: 'basketball', category: 'accessory', club: 'Bulls', season: '1997/98', era: 'vintage', price: '30.00', kitType: 'other' }, [['M', 2]], 6);
  // Soft-deleted: must never be visible anywhere in the public API.
  await addProduct({ name: 'Hidden Juventus Kit', slug: 'hidden-juve', sport: 'football', category: 'jersey', club: 'Juventus', season: '2003/04', era: 'vintage', price: '60.00', active: false }, [['M', 4]], 7);
});

afterAll(async () => {
  await srv.close();
  await pool.end();
});

// Every request comes from 127.0.0.1; keep the global limiter from tripping across tests.
beforeEach(() => globalLimiter.resetKey(ipKeyGenerator('127.0.0.1')));

const slugs = (res) => res.body.items.map((i) => i.slug);

describe('GET /api/products', () => {
  test('lists active products only, newest first, with the public shape', async () => {
    const res = await api.get('/api/products').expect(200);
    expect(slugs(res)).toEqual(['rm-26', 'rm-17', 'lakers-98', 'scarf', 'training-top', 'bang-tee']);
    expect(res.body.total).toBe(6);
    expect(res.body.page).toBe(1);
    expect(res.body.pages).toBe(1);
    expect(res.body.items[0]).toEqual({
      id: ids['rm-26'], slug: 'rm-26', name: 'Real Madrid Home 2026/27', club: 'Real Madrid', season: '2026/27',
      era: 'current', sport: 'football', category: 'jersey', kitType: 'home', price: '79.000',
      imagePath: '/uploads/seed/rm-26.svg', inStock: true,
    });
  });

  test('inStock is false when every variant has stock 0', async () => {
    const res = await api.get('/api/products?q=Lakers').expect(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].inStock).toBe(false);
  });

  test('filter by era=vintage returns only vintage products', async () => {
    const res = await api.get('/api/products?era=vintage').expect(200);
    expect(slugs(res).sort()).toEqual(['bang-tee', 'lakers-98', 'rm-17']);
    expect(res.body.items.every((i) => i.era === 'vintage')).toBe(true);
  });

  test('filters sport, category, club, season and price range combine', async () => {
    expect(slugs(await api.get('/api/products?sport=basketball').expect(200)).sort()).toEqual(['bang-tee', 'lakers-98']);
    expect(slugs(await api.get('/api/products?category=scarf').expect(200))).toEqual(['scarf']);
    expect(slugs(await api.get('/api/products?club=Real%20Madrid&season=2017%2F18').expect(200))).toEqual(['rm-17']);
    expect(slugs(await api.get('/api/products?minPrice=45&maxPrice=95.5&sort=price_asc').expect(200))).toEqual(['training-top', 'rm-26', 'lakers-98']);
  });

  test('empty filter values are ignored (the Shop form sends q=&sport=)', async () => {
    const res = await api.get('/api/products?q=&sport=&era=&minPrice=').expect(200);
    expect(res.body.total).toBe(6);
  });

  test('q "real" matches the club "Real Madrid" (case-insensitive)', async () => {
    const res = await api.get('/api/products?q=real').expect(200);
    expect(slugs(res).sort()).toEqual(['rm-17', 'rm-26']);
  });

  test("q \"' OR 1=1 --\" is just text: 200 with 0 items", async () => {
    const res = await api.get(`/api/products?q=${encodeURIComponent("' OR 1=1 --")}`).expect(200);
    expect(res.body.items).toEqual([]);
    expect(res.body.total).toBe(0);
  });

  test('% in q is literal, not a wildcard', async () => {
    const res = await api.get('/api/products?q=%25').expect(200);
    expect(slugs(res)).toEqual(['scarf']);
  });

  test('_ in q is literal, not a single-character wildcard', async () => {
    const res = await api.get('/api/products?q=_').expect(200);
    expect(slugs(res)).toEqual(['training-top']);
  });

  test('the escape character itself in q is literal', async () => {
    const res = await api.get('/api/products?q=!').expect(200);
    expect(slugs(res)).toEqual(['bang-tee']);
  });

  test('every allow-listed sort works', async () => {
    expect(slugs(await api.get('/api/products?sort=price_asc').expect(200))).toEqual(['scarf', 'bang-tee', 'training-top', 'rm-26', 'lakers-98', 'rm-17']);
    expect(slugs(await api.get('/api/products?sort=price_desc').expect(200))).toEqual(['rm-17', 'lakers-98', 'rm-26', 'training-top', 'bang-tee', 'scarf']);
    expect(slugs(await api.get('/api/products?sort=name').expect(200))).toEqual(['scarf', 'bang-tee', 'lakers-98', 'rm-17', 'rm-26', 'training-top']);
    expect(slugs(await api.get('/api/products?sort=newest').expect(200))[0]).toBe('rm-26');
  });

  test('sort outside the allow-list -> 400 (sort=id;DROP TABLE)', async () => {
    const res = await api.get(`/api/products?sort=${encodeURIComponent('id;DROP TABLE products')}`).expect(400);
    expect(res.body.fields.sort).toBeDefined();
    await api.get('/api/products?sort=created_at').expect(400);
    // The table is still there.
    await api.get('/api/products').expect(200);
  });

  test('pagination: limit/page slice the list and report pages', async () => {
    const res = await api.get('/api/products?limit=4&page=2').expect(200);
    expect(slugs(res)).toEqual(['training-top', 'bang-tee']);
    expect(res.body).toMatchObject({ total: 6, page: 2, pages: 2 });
  });

  test.each([
    ['limit=1000'], ['limit=0'], ['limit=49'], ['limit=abc'], ['page=0'], ['page=-1'], ['page=1.5'],
    ['minPrice=-1'], ['maxPrice=-5'], ['sport=hockey'], ['category=hat'], ['era=old'],
    ['q[$gt]='], ['sport=football&sport=basketball'], [`q=${'x'.repeat(101)}`],
  ])('invalid query %s -> 400', async (qs) => {
    const res = await api.get(`/api/products?${qs}`).expect(400);
    expect(res.body.error).toBe('Validation failed');
  });

  test('minPrice greater than maxPrice -> 400', async () => {
    await api.get('/api/products?minPrice=50&maxPrice=10').expect(400);
  });
});

describe('GET /api/products/:slug', () => {
  test('returns the product with its variants in size order', async () => {
    const res = await api.get('/api/products/rm-26').expect(200);
    expect(res.body).toMatchObject({ id: ids['rm-26'], slug: 'rm-26', price: '79.000', inStock: true });
    expect(res.body.variants).toEqual([
      { id: ids['rm-26:M'], size: 'M', stock: 10 },
      { id: ids['rm-26:L'], size: 'L', stock: 0 },
    ]);
  });

  test('inactive product -> 404', async () => {
    await api.get('/api/products/hidden-juve').expect(404);
  });

  test('unknown or malformed slug -> 404/400', async () => {
    await api.get('/api/products/no-such-kit').expect(404);
    await api.get(`/api/products/${encodeURIComponent("x' OR '1'='1")}`).expect(400);
  });
});

describe('GET /api/products/filters', () => {
  test('distinct clubs and seasons of active products only', async () => {
    const res = await api.get('/api/products/filters').expect(200);
    expect(res.body.clubs).toEqual(['Al-Faisaly', 'Barcelona', 'Bulls', 'Lakers', 'Real Madrid']);
    expect(res.body.seasons).toEqual(['2026/27', '2025/26', '2017/18', '1998/99', '1997/98']);
  });
});

describe('productRepo.list (defence in depth)', () => {
  test('a sort key outside the allow-list never reaches SQL: falls back to newest', async () => {
    const productRepo = require('../src/repositories/productRepo');
    const res = await productRepo.list({ sort: 'id; DROP TABLE products', page: 1, limit: 12 });
    expect(res.items[0].slug).toBe('rm-26');
    expect(res.total).toBe(6);
  });
});

describe('productRepo.findVariantForUpdate', () => {
  const productRepo = () => require('../src/repositories/productRepo');

  test('locks and returns an active variant with its product price', async () => {
    const row = await withTransaction((conn) => productRepo().findVariantForUpdate(conn, ids['rm-17:M']));
    expect(row).toEqual({
      variantId: ids['rm-17:M'], productId: ids['rm-17'], productName: 'Real Madrid Home 2017/18',
      size: 'M', stock: 1, price: '120.00',
    });
  });

  test('inactive product or unknown variant -> null', async () => {
    expect(await withTransaction((conn) => productRepo().findVariantForUpdate(conn, ids['hidden-juve:M']))).toBeNull();
    expect(await withTransaction((conn) => productRepo().findVariantForUpdate(conn, 999999))).toBeNull();
  });
});
