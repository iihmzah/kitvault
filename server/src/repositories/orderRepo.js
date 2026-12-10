'use strict';

// Data access for orders, order items and payments. Personal and card data is encrypted
// before it reaches SQL (encryptField) and decrypted only for the order's owner.
// IDOR defence: every read has "user_id = ?" bound to the session user's id.

const { pool } = require('../db/pool');
const { encryptField, decryptField } = require('../security/crypto');
const { toFils, formatJod } = require('../utils/money');

/** Inserts the order row; phone and address are encrypted at rest (spec §6). */
async function insertOrder(conn, { userId, orderNumber, subtotalFils, shippingFils, totalFils, shipping }) {
  const address = JSON.stringify({ line1: shipping.line1, city: shipping.city, country: shipping.country, postal: shipping.postal || null });
  const [r] = await conn.execute(
    `INSERT INTO orders (user_id, order_number, status, subtotal, shipping, total, ship_name, ship_phone_enc, ship_address_enc)
     VALUES (?, ?, 'paid', ?, ?, ?, ?, ?, ?)`,
    [userId, orderNumber, formatJod(subtotalFils), formatJod(shippingFils), formatJod(totalFils), shipping.fullName,
      encryptField(shipping.phone), encryptField(address)]
  );
  return r.insertId;
}

/** Price/name/size SNAPSHOT: later product edits or soft-deletes do not rewrite history. */
async function insertItem(conn, orderId, { variantId, productName, size, unitFils, quantity }) {
  await conn.execute(
    'INSERT INTO order_items (order_id, variant_id, product_name, size, unit_price, quantity) VALUES (?, ?, ?, ?, ?, ?)',
    [orderId, variantId, productName, size, formatJod(unitFils), quantity]
  );
}

/**
 * Stores the payment result. Only brand, ENCRYPTED last 4 and cardholder, and the random
 * sim_ token: there is no parameter (and no column) for the full number, CVV or expiry.
 */
async function insertPayment(conn, orderId, { simToken, brand, last4, cardholder, status }) {
  await conn.execute(
    `INSERT INTO payments (order_id, provider, sim_token, card_brand, card_last4_enc, cardholder_enc, status)
     VALUES (?, 'simulated', ?, ?, ?, ?, ?)`,
    [orderId, simToken, brand, encryptField(last4), encryptField(cardholder), status]
  );
}

/** The caller's orders, newest first. */
async function listForUser(userId) {
  const [rows] = await pool.execute(
    `SELECT o.order_number, o.status, o.total, o.created_at,
            (SELECT COALESCE(SUM(i.quantity), 0) FROM order_items i WHERE i.order_id = o.id) AS item_count
       FROM orders o WHERE o.user_id = ? ORDER BY o.created_at DESC, o.id DESC`,
    [userId]
  );
  return rows.map((r) => ({
    orderNumber: r.order_number,
    status: r.status,
    total: formatJod(toFils(r.total)),
    itemCount: Number(r.item_count),
    createdAt: r.created_at.toISOString(),
  }));
}

/** One order of the caller (null if it does not exist OR belongs to someone else). */
async function findForUser(userId, orderNumber) {
  const [rows] = await pool.execute('SELECT * FROM orders WHERE order_number = ? AND user_id = ?', [orderNumber, userId]);
  const o = rows[0];
  if (!o) return null;
  const [items] = await pool.execute(
    'SELECT product_name, size, unit_price, quantity FROM order_items WHERE order_id = ? ORDER BY id',
    [o.id]
  );
  const [payments] = await pool.execute('SELECT card_brand, card_last4_enc, status FROM payments WHERE order_id = ?', [o.id]);
  const address = JSON.parse(decryptField(o.ship_address_enc));
  const p = payments[0];
  return {
    orderNumber: o.order_number,
    status: o.status,
    createdAt: o.created_at.toISOString(),
    subtotal: formatJod(toFils(o.subtotal)),
    shipping: formatJod(toFils(o.shipping)),
    total: formatJod(toFils(o.total)),
    items: items.map((i) => ({
      productName: i.product_name,
      size: i.size,
      unitPrice: formatJod(toFils(i.unit_price)),
      quantity: i.quantity,
      lineTotal: formatJod(toFils(i.unit_price) * i.quantity),
    })),
    shipTo: { fullName: o.ship_name, phone: decryptField(o.ship_phone_enc), ...address },
    // Masked: even the owner only ever sees the last 4 digits.
    payment: p ? { brand: p.card_brand, card: `•••• ${decryptField(p.card_last4_enc)}`, status: p.status } : null,
  };
}

module.exports = { insertOrder, insertItem, insertPayment, listForUser, findForUser };
