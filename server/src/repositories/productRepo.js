'use strict';

// Data access for the public catalogue. Every value from the request is passed through a "?"
// placeholder (prepared statement); the only SQL text that varies is chosen from fixed
// strings in this file (WHERE fragments and the ORDER BY allow-list), never from user input.

const { pool } = require('../db/pool');
const { toFils, formatJod } = require('../utils/money');

// ORDER BY cannot be a "?" placeholder, so the sort key from the URL is only used to LOOK UP
// one of these fixed strings. Anything not in this map never reaches SQL (SQL injection).
// The id tie-breaker keeps pagination stable when two rows share a price or date.
const SORTS = Object.freeze({
  newest: 'p.created_at DESC, p.id DESC',
  price_asc: 'p.price ASC, p.id ASC',
  price_desc: 'p.price DESC, p.id DESC',
  name: 'p.name ASC, p.id ASC',
});

// Size order for the product page (the ENUM order in the schema).
const SIZE_ORDER = "FIELD(v.size, 'XS','S','M','L','XL','XXL','ONE')";

// Escape character for LIKE. "!" instead of "\" because backslash also has a meaning in
// MySQL string literals (and none at all under NO_BACKSLASH_ESCAPES): one meaning only.
const LIKE_ESCAPE = '!';

/**
 * Makes user text match LITERALLY inside a LIKE pattern: without this, a search for "%"
 * or "_" would act as a wildcard (matching everything). The escape char itself is escaped
 * first, otherwise "!" in the search could un-escape the next character.
 */
function escapeLike(text) {
  return text.replace(/[!%_]/g, (ch) => LIKE_ESCAPE + ch);
}

const LIST_COLUMNS = `p.id, p.slug, p.name, p.club, p.season, p.era, p.sport, p.category, p.kit_type,
  p.price, p.image_path,
  EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.stock > 0) AS in_stock`;

function toPublic(row) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    club: row.club,
    season: row.season,
    era: row.era,
    sport: row.sport,
    category: row.category,
    kitType: row.kit_type,
    price: formatJod(toFils(row.price)),
    imagePath: row.image_path,
    inStock: Boolean(row.in_stock),
  };
}

/** Builds the WHERE clause from validated filters: fixed SQL text + values in params. */
function buildWhere(f) {
  // Soft-deleted products (is_active = 0) are never visible to the public.
  const clauses = ['p.is_active = 1'];
  const params = [];
  if (f.q) {
    const pattern = `%${escapeLike(f.q)}%`;
    // ESCAPE declares which character escapeLike() used, so "!%" means a literal "%".
    clauses.push(`(p.name LIKE ? ESCAPE '${LIKE_ESCAPE}' OR p.club LIKE ? ESCAPE '${LIKE_ESCAPE}')`);
    params.push(pattern, pattern);
  }
  for (const [key, col] of [['sport', 'p.sport'], ['category', 'p.category'], ['era', 'p.era'], ['club', 'p.club'], ['season', 'p.season']]) {
    if (f[key] !== undefined) {
      clauses.push(`${col} = ?`);
      params.push(f[key]);
    }
  }
  if (f.minPrice !== undefined) {
    clauses.push('p.price >= ?');
    params.push(f.minPrice);
  }
  if (f.maxPrice !== undefined) {
    clauses.push('p.price <= ?');
    params.push(f.maxPrice);
  }
  return { where: clauses.join(' AND '), params };
}

/** Paged, filtered list. filters were validated by the route's zod schema. */
async function list(filters) {
  const { where, params } = buildWhere(filters);
  // Unknown keys fall back to "newest", so even a caller that skipped validation
  // cannot get its own text into ORDER BY.
  const orderBy = SORTS[filters.sort] || SORTS.newest;
  const offset = (filters.page - 1) * filters.limit;

  const [[{ total }]] = await pool.execute(`SELECT COUNT(*) AS total FROM products p WHERE ${where}`, params);
  // LIMIT/OFFSET as placeholders too; sent as strings because MySQL 8.0.22+ rejects numeric
  // LIMIT parameters in prepared statements (MariaDB accepts both).
  const [rows] = await pool.execute(
    `SELECT ${LIST_COLUMNS} FROM products p WHERE ${where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
    [...params, String(filters.limit), String(offset)]
  );
  const count = Number(total);
  return { items: rows.map(toPublic), total: count, page: filters.page, pages: Math.ceil(count / filters.limit) };
}

/** One ACTIVE product with its variants, or null. */
async function findBySlug(slug) {
  const [rows] = await pool.execute(`SELECT ${LIST_COLUMNS}, p.description, p.league FROM products p WHERE p.slug = ? AND p.is_active = 1`, [slug]);
  if (!rows[0]) return null;
  const [variants] = await pool.execute(
    `SELECT v.id, v.size, v.stock FROM product_variants v WHERE v.product_id = ? ORDER BY ${SIZE_ORDER}`,
    [rows[0].id]
  );
  return {
    ...toPublic(rows[0]),
    league: rows[0].league,
    description: rows[0].description,
    variants: variants.map((v) => ({ id: v.id, size: v.size, stock: v.stock })),
  };
}

/** Distinct clubs and seasons of active products, for the Shop filter dropdowns. */
async function filterOptions() {
  const [clubs] = await pool.execute('SELECT DISTINCT club FROM products WHERE is_active = 1 AND club IS NOT NULL ORDER BY club');
  const [seasons] = await pool.execute('SELECT DISTINCT season FROM products WHERE is_active = 1 AND season IS NOT NULL ORDER BY season DESC');
  return { clubs: clubs.map((r) => r.club), seasons: seasons.map((r) => r.season) };
}

/**
 * Locks one variant row (SELECT ... FOR UPDATE) inside the caller's transaction and returns
 * it with its product's current DB price. The lock makes concurrent cart/checkout requests
 * for the same variant wait their turn, so two buyers cannot both take the last piece.
 * Returns null for unknown variants AND for soft-deleted products: they cannot be bought.
 * price is the DECIMAL string from the DB - the only price the server ever trusts.
 */
async function findVariantForUpdate(conn, variantId) {
  const [rows] = await conn.execute(
    `SELECT v.id AS variant_id, v.product_id, p.name, v.size, v.stock, p.price
       FROM product_variants v JOIN products p ON p.id = v.product_id
      WHERE v.id = ? AND p.is_active = 1
      FOR UPDATE`,
    [variantId]
  );
  const r = rows[0];
  if (!r) return null;
  return { variantId: r.variant_id, productId: r.product_id, productName: r.name, size: r.size, stock: r.stock, price: r.price };
}

// ---------------------------------------------------------------------------------------
// Admin functions (routes/admin/products.js, behind requireRole('admin')).
// ---------------------------------------------------------------------------------------

/** Full product (active or not) with variants, for the admin edit form and audit logs. */
async function adminGet(id, conn = pool) {
  const [rows] = await conn.execute('SELECT * FROM products WHERE id = ?', [id]);
  const p = rows[0];
  if (!p) return null;
  const [variants] = await conn.execute(
    `SELECT v.id, v.size, v.stock FROM product_variants v WHERE v.product_id = ? ORDER BY ${SIZE_ORDER}`,
    [id]
  );
  return {
    id: p.id, name: p.name, slug: p.slug, sport: p.sport, category: p.category, club: p.club, league: p.league,
    season: p.season, era: p.era, kitType: p.kit_type, description: p.description,
    // Raw DECIMAL string here (exact value for audit before/after) and formatted for display.
    priceRaw: p.price, price: formatJod(toFils(p.price)),
    imagePath: p.image_path, isActive: Boolean(p.is_active),
    variants: variants.map((v) => ({ id: v.id, size: v.size, stock: v.stock })),
  };
}

/** Admin list: inactive products included, newest first, optional name/club search. */
async function adminList({ q, page, limit }) {
  const params = [];
  let where = '1 = 1';
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    where = `(p.name LIKE ? ESCAPE '${LIKE_ESCAPE}' OR p.club LIKE ? ESCAPE '${LIKE_ESCAPE}')`;
    params.push(pattern, pattern);
  }
  const [[{ total }]] = await pool.execute(`SELECT COUNT(*) AS total FROM products p WHERE ${where}`, params);
  const [rows] = await pool.execute(
    `SELECT p.id, p.name, p.slug, p.sport, p.category, p.club, p.season, p.era, p.price, p.image_path, p.is_active,
            (SELECT COALESCE(SUM(v.stock), 0) FROM product_variants v WHERE v.product_id = p.id) AS total_stock
       FROM products p WHERE ${where} ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`,
    [...params, String(limit), String((page - 1) * limit)]
  );
  const count = Number(total);
  return {
    items: rows.map((r) => ({
      id: r.id, name: r.name, slug: r.slug, sport: r.sport, category: r.category, club: r.club, season: r.season,
      era: r.era, price: formatJod(toFils(r.price)), imagePath: r.image_path, isActive: Boolean(r.is_active),
      totalStock: Number(r.total_stock),
    })),
    total: count,
    page,
    pages: Math.ceil(count / limit),
  };
}

// Column list is fixed here; values always go through "?" placeholders.
const PRODUCT_COLUMNS = ['name', 'slug', 'sport', 'category', 'club', 'league', 'season', 'era', 'kit_type', 'description', 'price', 'is_active'];

function productValues(d) {
  return [d.name, d.slug, d.sport, d.category, d.club ?? null, d.league ?? null, d.season ?? null, d.era, d.kitType,
    d.description ?? null, d.price, d.isActive === false ? 0 : 1];
}

async function insertProduct(conn, data) {
  const [r] = await conn.execute(
    `INSERT INTO products (${PRODUCT_COLUMNS.join(', ')}) VALUES (${PRODUCT_COLUMNS.map(() => '?').join(', ')})`,
    productValues(data)
  );
  return r.insertId;
}

async function updateProduct(conn, id, data) {
  await conn.execute(
    `UPDATE products SET ${PRODUCT_COLUMNS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
    [...productValues(data), id]
  );
}

class StockChangedError extends Error {
  constructor(size, stock) {
    super(`Stock for size ${size} changed to ${stock} while you were editing. Reload the product and try again.`);
    this.status = 409;
  }
}

/**
 * Makes the product's variants match the list (size -> stock). Sizes no longer listed are
 * deleted if no order ever used them; otherwise kept with stock 0 so order history
 * (order_items -> variant) stays intact.
 */
async function replaceVariants(conn, productId, variants) {
  // Lock this product's sizes (ascending id, the same order checkout locks in, so the two
  // cannot deadlock). From here until commit no sale can change the stock we compare against.
  const [locked] = await conn.execute(
    'SELECT id, size, stock FROM product_variants WHERE product_id = ? ORDER BY id FOR UPDATE',
    [productId]
  );
  const live = new Map(locked.map((r) => [r.size, r.stock]));
  for (const v of variants) {
    const current = live.get(v.size);
    // loadedStock = the stock the admin's form showed when it was opened. If a customer bought
    // since then, writing the form's number back would resurrect sold items (the last vintage
    // piece could be sold twice).
    if (current !== undefined && v.loadedStock !== undefined && current !== v.loadedStock) {
      // The admin did not touch this size: keep the live stock.
      if (v.stock === v.loadedStock) continue;
      // The admin changed it, but it also changed underneath them: refuse, nothing is saved.
      throw new StockChangedError(v.size, current);
    }
    await conn.execute(
      `INSERT INTO product_variants (product_id, size, stock) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE stock = VALUES(stock)`,
      [productId, v.size, v.stock]
    );
  }
  const [existing] = await conn.execute('SELECT id, size FROM product_variants WHERE product_id = ?', [productId]);
  const keep = new Set(variants.map((v) => v.size));
  for (const row of existing.filter((e) => !keep.has(e.size))) {
    const [[used]] = await conn.execute('SELECT COUNT(*) AS n FROM order_items WHERE variant_id = ?', [row.id]);
    if (Number(used.n) > 0) await conn.execute('UPDATE product_variants SET stock = 0 WHERE id = ?', [row.id]);
    else await conn.execute('DELETE FROM product_variants WHERE id = ?', [row.id]);
  }
}

/** Soft delete (Review Focus 3): the row stays so past orders keep their item details. */
async function softDelete(id) {
  const [r] = await pool.execute('UPDATE products SET is_active = 0 WHERE id = ?', [id]);
  return r.affectedRows === 1;
}

async function setImage(id, imagePath) {
  await pool.execute('UPDATE products SET image_path = ? WHERE id = ?', [imagePath, id]);
}

module.exports = {
  StockChangedError,
  list, findBySlug, filterOptions, findVariantForUpdate, escapeLike, SORTS,
  adminGet, adminList, insertProduct, updateProduct, replaceVariants, softDelete, setImage,
};
