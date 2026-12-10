'use strict';

// Data access for the server-side cart. IDOR defence: EVERY query that reads or changes a
// cart line has "user_id = ?" bound to the logged-in user's id (from the session, never from
// the request), so guessing another user's cart item id finds nothing.
// Prices are never stored here: they are always joined in from products (no tampering).

const { pool } = require('../db/pool');
const { toFils, formatJod } = require('../utils/money');

/** The user's cart with live DB prices. Lines of soft-deleted products are left out. */
async function listForUser(userId) {
  const [rows] = await pool.execute(
    `SELECT c.id, c.variant_id, p.name, v.size, p.price, c.quantity, v.stock
       FROM cart_items c
       JOIN product_variants v ON v.id = c.variant_id
       JOIN products p ON p.id = v.product_id
      WHERE c.user_id = ? AND p.is_active = 1
      ORDER BY c.id`,
    [userId]
  );
  let subtotal = 0;
  const items = rows.map((r) => {
    // Integer fils: no floating-point rounding in money maths.
    const unit = toFils(r.price);
    const line = unit * r.quantity;
    subtotal += line;
    return {
      id: r.id,
      variantId: r.variant_id,
      productName: r.name,
      size: r.size,
      unitPrice: formatJod(unit),
      quantity: r.quantity,
      lineTotal: formatJod(line),
      stock: r.stock,
    };
  });
  return { items, subtotal: formatJod(subtotal) };
}

/** The user's line for a variant, locked for the rest of the transaction (or null). */
async function findLineForUpdate(conn, userId, variantId) {
  const [rows] = await conn.execute(
    'SELECT id, quantity FROM cart_items WHERE user_id = ? AND variant_id = ? FOR UPDATE',
    [userId, variantId]
  );
  return rows[0] || null;
}

/** One line by id, but ONLY if it belongs to userId (another user's id -> null -> 404). */
async function findOwnedLine(conn, userId, itemId) {
  const [rows] = await conn.execute('SELECT id, variant_id, quantity FROM cart_items WHERE id = ? AND user_id = ?', [itemId, userId]);
  return rows[0] || null;
}

async function insertLine(conn, userId, variantId, quantity) {
  await conn.execute('INSERT INTO cart_items (user_id, variant_id, quantity) VALUES (?, ?, ?)', [userId, variantId, quantity]);
}

/** Sets the quantity; user_id in the WHERE again, so this can only touch the caller's own line. */
async function setQuantity(conn, userId, itemId, quantity) {
  const [r] = await conn.execute('UPDATE cart_items SET quantity = ? WHERE id = ? AND user_id = ?', [quantity, itemId, userId]);
  return r.affectedRows === 1;
}

/** Deletes the caller's own line; false if it does not exist or belongs to someone else. */
async function deleteLine(userId, itemId) {
  const [r] = await pool.execute('DELETE FROM cart_items WHERE id = ? AND user_id = ?', [itemId, userId]);
  return r.affectedRows === 1;
}

module.exports = { listForUser, findLineForUpdate, findOwnedLine, insertLine, setQuantity, deleteLine };
