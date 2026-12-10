'use strict';

// /api/products: the public catalogue (guests allowed, spec §7.1). Read-only, so no CSRF
// token is needed; every query parameter is validated before it gets near SQL (spec §7.5).

const express = require('express');
const { z } = require('zod');
const { validate } = require('../middleware/validate');
const productRepo = require('../repositories/productRepo');

const router = express.Router();

/** Treats "" as "not given": the Shop form sends empty filters (q=&sport=). */
const optional = (schema) => z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

// Free text: control characters stripped, trimmed, max 100 chars (bounded work for LIKE).
// z.string() also rejects arrays/objects such as ?q[$gt]= (parameter pollution).
const text = (max) =>
  z.string().max(max).transform((s) => s.replace(/\p{Cc}/gu, '').trim());

// Prices: plain decimal numbers >= 0 with at most 2 decimals, like the DECIMAL(10,2) column.
const price = z.coerce.number().min(0).max(99999999.99);

const listQuery = z
  .object({
    q: optional(text(100)),
    // Enums: only the values the schema allows; anything else is a 400, not a query.
    sport: optional(z.enum(['football', 'basketball'])),
    category: optional(z.enum(['jersey', 'shorts', 'socks', 'ball', 'scarf', 'accessory'])),
    era: optional(z.enum(['current', 'vintage'])),
    club: optional(text(100)),
    // Seasons look like "2017/18" or "1998".
    season: optional(z.string().regex(/^\d{4}(\/\d{2})?$/)),
    minPrice: optional(price),
    maxPrice: optional(price),
    // Sort ALLOW-LIST: only the keys of productRepo.SORTS pass; "id;DROP TABLE" -> 400.
    sort: optional(z.enum(Object.keys(productRepo.SORTS))).default('newest'),
    // Bounded paging: limit 1-48 stops "limit=1000000" from dumping the table in one go.
    page: optional(z.coerce.number().int().min(1).max(100000)).default(1),
    limit: optional(z.coerce.number().int().min(1).max(48)).default(12),
  })
  .refine((f) => f.minPrice === undefined || f.maxPrice === undefined || f.minPrice <= f.maxPrice, {
    message: 'minPrice must not exceed maxPrice',
    path: ['minPrice'],
  });

// Slugs are lower-case letters, digits and dashes only; anything else is rejected unread.
const slugParams = z.object({ slug: z.string().regex(/^[a-z0-9-]{1,160}$/) });

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

router.get('/', validate({ query: listQuery }), wrap(async (req, res) => {
  res.json(await productRepo.list(req.query));
}));

// Registered before "/:slug" so "filters" is not mistaken for a product slug.
router.get('/filters', wrap(async (req, res) => {
  res.json(await productRepo.filterOptions());
}));

router.get('/:slug', validate({ params: slugParams }), wrap(async (req, res) => {
  const product = await productRepo.findBySlug(req.params.slug);
  // Inactive (soft-deleted) and unknown products look the same: 404.
  if (!product) return res.status(404).json({ error: 'Product not found' });
  return res.json(product);
}));

module.exports = router;
