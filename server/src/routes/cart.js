'use strict';

// /api/cart: the logged-in user's cart (spec §6, §7.1, §7.8). Every route needs a session
// (requireAuth); all changes are behind csrfProtect (mounted in app.js).

const express = require('express');
const { z } = require('zod');
const { validate } = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const { withTransaction } = require('../db/pool');
const productRepo = require('../repositories/productRepo');
const cartRepo = require('../repositories/cartRepo');

const router = express.Router();

// Spec §6: 1-10 per line. A real JSON integer only ("2" or 1.5 -> 400).
const MAX_PER_LINE = 10;
const quantity = z.number().int().min(1).max(MAX_PER_LINE);
const id = z.number().int().positive().max(4294967295);

// Only variantId and quantity are read. zod drops everything else, so a "price", "subtotal"
// or "userId" sent by the client never reaches the handler (price tampering / mass assignment).
const addBody = z.object({ variantId: id, quantity });
const patchBody = z.object({ quantity });
// Digits only in the URL ("1 OR 1=1" -> 400 before any query runs).
const itemParams = z.object({ itemId: z.string().regex(/^\d{1,10}$/).transform(Number) });

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

/** A rejected cart change with an HTTP status; thrown inside the transaction to roll it back. */
class CartError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Checks a line's RESULTING quantity against stock and the per-line maximum.
 * Too many -> 409 with the real number left; never silently capped (Review Focus 5),
 * so the user knows exactly what they are getting.
 */
function checkQuantity(total, stock) {
  if (stock <= 0) throw new CartError(409, 'Out of stock');
  if (total > stock) throw new CartError(409, `Only ${stock} left in stock`);
  if (total > MAX_PER_LINE) throw new CartError(409, `Maximum ${MAX_PER_LINE} per item`);
}

// The user id ALWAYS comes from the session (req.user, set by requireAuth), never the body.
router.use(requireAuth);

router.get('/', wrap(async (req, res) => {
  res.json(await cartRepo.listForUser(req.user.id));
}));

router.post('/', validate({ body: addBody }), wrap(async (req, res) => {
  const { variantId, quantity: qty } = req.body;
  await withTransaction(async (conn) => {
    // Lock the variant row first: concurrent adds of the same variant queue up here, so the
    // read-check-write below cannot interleave and exceed stock. Null = unknown or inactive.
    const variant = await productRepo.findVariantForUpdate(conn, variantId);
    if (!variant) throw new CartError(404, 'Product not found');
    const line = await cartRepo.findLineForUpdate(conn, req.user.id, variantId);
    // Adding to an existing line increments it; the TOTAL must still fit stock and the limit.
    const total = (line ? line.quantity : 0) + qty;
    checkQuantity(total, variant.stock);
    if (line) await cartRepo.setQuantity(conn, req.user.id, line.id, total);
    else await cartRepo.insertLine(conn, req.user.id, variantId, total);
  });
  res.status(201).json(await cartRepo.listForUser(req.user.id));
}));

router.patch('/:itemId', validate({ params: itemParams, body: patchBody }), wrap(async (req, res) => {
  await withTransaction(async (conn) => {
    // Ownership: another user's item id is "not found" (404), never "forbidden" (403),
    // so ids of other carts cannot even be confirmed to exist.
    const line = await cartRepo.findOwnedLine(conn, req.user.id, req.params.itemId);
    if (!line) throw new CartError(404, 'Cart item not found');
    // Same lock order as POST (variant first) so the two cannot deadlock.
    const variant = await productRepo.findVariantForUpdate(conn, line.variant_id);
    if (!variant) throw new CartError(404, 'Product not found');
    checkQuantity(req.body.quantity, variant.stock);
    // user_id is in this UPDATE's WHERE as well; 0 rows = deleted meanwhile.
    if (!(await cartRepo.setQuantity(conn, req.user.id, line.id, req.body.quantity))) {
      throw new CartError(404, 'Cart item not found');
    }
  });
  res.json(await cartRepo.listForUser(req.user.id));
}));

router.delete('/:itemId', validate({ params: itemParams }), wrap(async (req, res) => {
  // Deletes only if the line belongs to the caller (WHERE id = ? AND user_id = ?).
  if (!(await cartRepo.deleteLine(req.user.id, req.params.itemId))) {
    return res.status(404).json({ error: 'Cart item not found' });
  }
  return res.status(204).end();
}));

// Turns CartError into its JSON response; anything else goes to the central error handler.
router.use((err, req, res, next) => {
  if (err instanceof CartError) return res.status(err.status).json({ error: err.message });
  return next(err);
});

module.exports = router;
