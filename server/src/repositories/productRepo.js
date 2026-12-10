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

module.exports = { list, findBySlug, filterOptions, findVariantForUpdate, escapeLike, SORTS };
