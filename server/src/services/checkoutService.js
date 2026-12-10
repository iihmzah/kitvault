'use strict';

// Checkout (spec §7.8): one database transaction that either does EVERYTHING (order, items,
// payment, stock decrement, cart cleared) or NOTHING. Totals are recomputed from DB prices;
// nothing price-related is read from the request.

const crypto = require('crypto');
const { pool, withTransaction } = require('../db/pool');
const productRepo = require('../repositories/productRepo');
const orderRepo = require('../repositories/orderRepo');
const paymentSimulator = require('./paymentSimulator');
const { toFils } = require('../utils/money');

// Spec Global Constraints: 3.000 JOD flat shipping, free from 50.000 JOD (fils).
const SHIPPING_FILS = 3000;
const FREE_SHIPPING_FROM_FILS = 50000;

// Crockford base32 (no I, L, O, U: no look-alike characters).
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * "KV-" + 10 random Crockford characters (50 bits). Random, not the sequential id, so order
 * numbers cannot be guessed or counted (no enumeration of other people's orders).
 */
function newOrderNumber() {
  let s = 'KV-';
  // crypto.randomInt is uniform (no modulo bias) and cryptographically secure.
  for (let i = 0; i < 10; i += 1) s += CROCKFORD[crypto.randomInt(32)];
  return s;
}

/** A checkout failure with an HTTP status and a message safe to show the user. */
class CheckoutError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function shippingFor(subtotalFils) {
  return subtotalFils >= FREE_SHIPPING_FROM_FILS ? 0 : SHIPPING_FILS;
}

/**
 * placeOrder({ userId, shipping, card }) -> { orderNumber, totalFils, items }
 * Throws CheckoutError (400 empty / 409 stock / 402 declined) or PaymentError (422).
 * A decline throws AFTER charging, so the transaction rolls back: nothing is written.
 */
async function placeOrder({ userId, shipping, card }) {
  return withTransaction(async (conn) => {
    // 1. Which variants are in the cart (plain read, just to know what to lock).
    const [peek] = await conn.execute('SELECT variant_id FROM cart_items WHERE user_id = ?', [userId]);
    // 2. Lock those variant rows FOR UPDATE, always in ascending id order (the same order for
    //    every buyer, so two checkouts cannot deadlock). A second buyer of the last piece now
    //    WAITS here until the first transaction commits, then sees the new stock (race fix).
    const variantIds = [...new Set(peek.map((r) => r.variant_id))].sort((a, b) => a - b);
    const variants = new Map();
    for (const id of variantIds) {
      // null = product soft-deleted since it was added: it is not sold (and leaves the cart).
      const v = await productRepo.findVariantForUpdate(conn, id);
      if (v) variants.set(id, v);
    }
    // 3. Re-read the cart lines under lock: what we charge is exactly what we delete below.
    const [lines] = await conn.execute('SELECT id, variant_id, quantity FROM cart_items WHERE user_id = ? FOR UPDATE', [userId]);
    // A line added between steps 1 and 3 was not locked: ask the user to review instead of guessing.
    if (lines.some((l) => !variantIds.includes(l.variant_id))) throw new CheckoutError(409, 'Your cart changed, please review it');

    const items = [];
    for (const l of lines) {
      const v = variants.get(l.variant_id);
      if (!v) continue;
      // Stock is re-checked under the lock; too few -> 409 with the real number, never a partial order.
      if (v.stock <= 0) throw new CheckoutError(409, `${v.productName} (${v.size}) is out of stock`);
      if (l.quantity > v.stock) throw new CheckoutError(409, `Only ${v.stock} left in stock for ${v.productName} (${v.size})`);
      // Unit price from the DB row we just locked - the only price the server trusts.
      items.push({ variantId: v.variantId, productName: v.productName, size: v.size, unitFils: toFils(v.price), quantity: l.quantity });
    }
    if (items.length === 0) throw new CheckoutError(400, 'Your cart is empty');

    // Integer fils maths: no floating-point rounding.
    const subtotalFils = items.reduce((sum, i) => sum + i.unitFils * i.quantity, 0);
    const shippingFils = shippingFor(subtotalFils);
    const totalFils = subtotalFils + shippingFils;

    // 4. Charge the server-computed total (PaymentError 422 propagates and rolls back).
    const result = paymentSimulator.charge({ ...card, amountFils: totalFils });
    if (result.status !== 'approved') throw new CheckoutError(402, 'Payment declined');

    // 5. Write order, items and payment (encrypted fields inside orderRepo).
    const orderNumber = newOrderNumber();
    const orderId = await orderRepo.insertOrder(conn, { userId, orderNumber, subtotalFils, shippingFils, totalFils, shipping });
    for (const item of items) {
      await orderRepo.insertItem(conn, orderId, item);
      // "AND stock >= ?" is a second guard: even if a check above were wrong, the row would
      // not change (0 rows) instead of going negative (this DB may not run in strict mode,
      // where an UNSIGNED underflow would silently become 0).
      const [u] = await conn.execute('UPDATE product_variants SET stock = stock - ? WHERE id = ? AND stock >= ?', [item.quantity, item.variantId, item.quantity]);
      if (u.affectedRows !== 1) throw new CheckoutError(409, `Only ${variants.get(item.variantId).stock} left in stock`);
    }
    await orderRepo.insertPayment(conn, orderId, {
      simToken: result.simToken, brand: result.brand, last4: result.last4, cardholder: card.cardholder, status: 'approved',
    });
    // 6. Empty the cart: exactly the lines read under lock (user_id in the WHERE as well).
    for (const l of lines) await conn.execute('DELETE FROM cart_items WHERE id = ? AND user_id = ?', [l.id, userId]);

    return { orderNumber, totalFils, subtotalFils, shippingFils, items };
  });
}

/** Email address and name of the buyer, for the confirmation mail. */
async function emailOf(userId) {
  const [rows] = await pool.execute('SELECT email, full_name FROM users WHERE id = ?', [userId]);
  return rows[0] || null;
}

module.exports = { placeOrder, CheckoutError, newOrderNumber, emailOf, SHIPPING_FILS, FREE_SHIPPING_FROM_FILS };
