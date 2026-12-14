'use strict';

// /api/admin/products: product CRUD and image upload (admin only - guarded in ./index.js).

const express = require('express');
const { z } = require('zod');
const { validate } = require('../../middleware/validate');
const { imageUpload, saveProductImage } = require('../../middleware/upload');
const { logAdminAction } = require('../../security/logger');
const { withTransaction } = require('../../db/pool');
const { cleanText } = require('../../utils/schemas');
const productRepo = require('../../repositories/productRepo');

const router = express.Router();

const SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'ONE'];
const optionalText = (max) => z.preprocess((v) => (v === '' ? null : v), cleanText(1, max).nullable().optional());

/** "Real Madrid Home 2017/18" -> "real-madrid-home-2017-18". */
function slugify(name) {
  return name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 160) || 'product';
}

// Every field allow-listed and bounded; enums match the DB ENUMs. Unknown keys are dropped.
const productBody = z
  .object({
    name: cleanText(1, 150),
    slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(160).optional(),
    sport: z.enum(['football', 'basketball']),
    category: z.enum(['jersey', 'shorts', 'socks', 'ball', 'scarf', 'accessory']),
    club: optionalText(100),
    league: optionalText(100),
    season: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^\d{4}(\/\d{2})?$/).nullable().optional()),
    era: z.enum(['current', 'vintage']),
    kitType: z.enum(['home', 'away', 'third', 'gk', 'other']).default('other'),
    // Plain text only (stored and shown as text, never HTML).
    description: z.preprocess((v) => (v === '' ? null : v), z.string().max(5000).nullable().optional()),
    // Money as an exact decimal STRING with max 2 decimals (matches DECIMAL(10,2)); never a float.
    price: z.union([z.string(), z.number()]).transform(String).pipe(z.string().regex(/^\d{1,8}(\.\d{1,2})?$/)),
    isActive: z.boolean().optional(),
    variants: z
      .array(
        z.object({
          size: z.enum(SIZES),
          stock: z.number().int().min(0).max(100000),
          // Stock the form showed when it was opened; lets the server detect sales made meanwhile.
          loadedStock: z.number().int().min(0).max(100000).optional(),
        })
      )
      .max(SIZES.length)
      .refine((vs) => new Set(vs.map((v) => v.size)).size === vs.length, { message: 'Each size only once' }),
  })
  .transform((d) => ({ ...d, slug: d.slug || slugify(d.name) }));

const idParams = z.object({ id: z.string().regex(/^\d{1,10}$/).transform(Number) });
const listQuery = z.object({
  q: z.preprocess((v) => (v === '' ? undefined : v), cleanText(1, 100).optional()),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

/** Audit snapshot: the fields an admin can change (raw DB price, so before/after is exact). */
function snapshot(p) {
  if (!p) return null;
  const { priceRaw, price, variants, ...rest } = p;
  return { ...rest, price: priceRaw, variants: variants.map((v) => ({ size: v.size, stock: v.stock })) };
}

function publicAdmin(p) {
  const { priceRaw, ...rest } = p;
  return rest;
}

router.get('/', validate({ query: listQuery }), wrap(async (req, res) => {
  res.json(await productRepo.adminList(req.query));
}));

router.get('/:id', validate({ params: idParams }), wrap(async (req, res) => {
  const p = await productRepo.adminGet(req.params.id);
  if (!p) return res.status(404).json({ error: 'Product not found' });
  return res.json(publicAdmin(p));
}));

router.post('/', validate({ body: productBody }), wrap(async (req, res) => {
  let id;
  try {
    // Product and variants are created together or not at all.
    id = await withTransaction(async (conn) => {
      const newId = await productRepo.insertProduct(conn, req.body);
      await productRepo.replaceVariants(conn, newId, req.body.variants);
      return newId;
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'A product with this slug already exists' });
    throw err;
  }
  const after = await productRepo.adminGet(id);
  await logAdminAction(req, { action: 'product.create', target: { productId: id }, after: snapshot(after) });
  return res.status(201).json(publicAdmin(after));
}));

router.put('/:id', validate({ params: idParams, body: productBody }), wrap(async (req, res) => {
  const { id } = req.params;
  const before = await productRepo.adminGet(id);
  if (!before) return res.status(404).json({ error: 'Product not found' });
  // PUT replaces the editable fields; isActive omitted keeps the current state.
  const data = { ...req.body, isActive: req.body.isActive ?? before.isActive };
  try {
    await withTransaction(async (conn) => {
      await productRepo.updateProduct(conn, id, data);
      await productRepo.replaceVariants(conn, id, data.variants);
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'A product with this slug already exists' });
    // Transaction rolled back: neither the fields nor any stock were changed.
    if (err instanceof productRepo.StockChangedError) return res.status(409).json({ error: err.message });
    throw err;
  }
  const after = await productRepo.adminGet(id);
  await logAdminAction(req, { action: 'product.update', target: { productId: id }, before: snapshot(before), after: snapshot(after) });
  return res.json(publicAdmin(after));
}));

// DELETE = soft delete (is_active = 0): order history keeps pointing at a real row.
router.delete('/:id', validate({ params: idParams }), wrap(async (req, res) => {
  const before = await productRepo.adminGet(req.params.id);
  if (!before || !(await productRepo.softDelete(req.params.id))) return res.status(404).json({ error: 'Product not found' });
  await logAdminAction(req, {
    action: 'product.delete', target: { productId: req.params.id }, before: { isActive: before.isActive }, after: { isActive: false },
  });
  return res.status(204).end();
}));

// Multipart upload: parsed by imageUpload (size limit + magic-byte check) - see middleware/upload.js.
router.post('/:id/image', validate({ params: idParams }), wrap(async (req, res, next) => {
  const before = await productRepo.adminGet(req.params.id);
  if (!before) return res.status(404).json({ error: 'Product not found' });
  return imageUpload(req, res, async () => {
    try {
      const imagePath = await saveProductImage(req.image);
      await productRepo.setImage(before.id, imagePath);
      await logAdminAction(req, {
        action: 'product.image', target: { productId: before.id }, before: { imagePath: before.imagePath }, after: { imagePath },
      });
      res.json({ imagePath });
    } catch (err) {
      next(err);
    }
  });
}));

module.exports = router;
