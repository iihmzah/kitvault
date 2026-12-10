'use strict';

// /api/orders: checkout and the user's own order history (spec §7.1, §7.8).
// All routes need a session; POST is behind csrfProtect (app.js).

const express = require('express');
const { z } = require('zod');
const { validate } = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const { logEvent } = require('../security/logger');
const { escapeHtml, send } = require('../services/mailer');
const { formatJod } = require('../utils/money');
const checkoutService = require('../services/checkoutService');
const { PaymentError } = require('../services/paymentSimulator');
const orderRepo = require('../repositories/orderRepo');

const router = express.Router();

/** Text field: control characters stripped and trimmed, then length-checked (spec §7.5). */
const text = (min, max) =>
  z.string().max(max * 3).transform((s) => s.replace(/\p{Cc}/gu, '').trim()).pipe(z.string().min(min).max(max));

const shippingSchema = z.object({
  fullName: text(1, 100),
  // Digits, spaces, + ( ) - only.
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/),
  line1: text(1, 200),
  city: text(1, 100),
  country: text(2, 64),
  postal: z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().regex(/^[A-Za-z0-9 -]{2,12}$/).optional()),
});

// Card fields are format-checked here (400) and fully checked by the simulator (422).
// They exist only in this request: they are never put in the session, a log or the DB.
const cardSchema = z.object({
  cardNumber: z.string().regex(/^[0-9 -]{12,23}$/),
  expMonth: z.number().int().min(1).max(12),
  expYear: z.number().int().min(2000).max(2100),
  cvv: z.string().regex(/^\d{3,4}$/),
  cardholder: text(1, 100),
});

// Only shipping and card are read: totals/prices/items sent by the client are dropped (tampering).
const checkoutBody = z.object({ shipping: shippingSchema, card: cardSchema });
const orderParams = z.object({ orderNumber: z.string().regex(/^KV-[0-9A-HJKMNP-TV-Z]{10}$/) });

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

/** Confirmation email: every user-supplied value HTML-escaped (no markup injection). */
function confirmationHtml(user, order) {
  const rows = order.items
    .map((i) => `<tr><td>${escapeHtml(i.productName)} (${escapeHtml(i.size)})</td><td>${i.quantity}</td><td>${formatJod(i.unitFils * i.quantity)} JOD</td></tr>`)
    .join('');
  return `<p>Hi ${escapeHtml(user.full_name)},</p>
<p>Thank you for your order <strong>${escapeHtml(order.orderNumber)}</strong>.</p>
<table>${rows}</table>
<p>Subtotal ${formatJod(order.subtotalFils)} JOD, shipping ${formatJod(order.shippingFils)} JOD, total <strong>${formatJod(order.totalFils)} JOD</strong>.</p>`;
}

router.use(requireAuth);

router.post('/checkout', validate({ body: checkoutBody }), wrap(async (req, res) => {
  const userId = req.user.id;
  let order;
  try {
    order = await checkoutService.placeOrder({ userId, shipping: req.body.shipping, card: req.body.card });
  } catch (err) {
    if (err instanceof checkoutService.CheckoutError && err.status === 402) {
      // Declines are logged (no card data, only the fact) and feed detector rule 3.
      await logEvent({ type: 'PAYMENT_DECLINED', severity: 'warning', req, userId, details: { reason: 'declined' } });
      return res.status(402).json({ error: err.message });
    }
    if (err instanceof checkoutService.CheckoutError || err instanceof PaymentError) {
      return res.status(err.status).json({ error: err.message });
    }
    throw err;
  }

  // After COMMIT only, so the log and email never describe an order that rolled back.
  await logEvent({ type: 'ORDER_PLACED', req, userId, details: { orderNumber: order.orderNumber, total: formatJod(order.totalFils) } });
  try {
    const user = await checkoutService.emailOf(userId);
    await send({ to: user.email, subject: `KitVault order ${order.orderNumber}`, html: confirmationHtml(user, order) });
  } catch (err) {
    // The order is paid and stored; a mail failure must not turn it into an error page.
    console.error(`[orders] confirmation email failed: ${err.message}`);
  }
  return res.status(201).json({ orderNumber: order.orderNumber, total: formatJod(order.totalFils) });
}));

router.get('/', wrap(async (req, res) => {
  res.json({ orders: await orderRepo.listForUser(req.user.id) });
}));

router.get('/:orderNumber', validate({ params: orderParams }), wrap(async (req, res) => {
  // Ownership in the query: another user's order number answers 404, exactly like a wrong one.
  const order = await orderRepo.findForUser(req.user.id, req.params.orderNumber);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  return res.json(order);
}));

module.exports = router;
