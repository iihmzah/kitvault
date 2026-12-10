'use strict';

// /api/admin/logs: security-log monitoring with filters (spec §7.10).

const express = require('express');
const { z } = require('zod');
const { validate } = require('../../middleware/validate');
const adminRepo = require('../../repositories/adminRepo');

const router = express.Router();
const blank = (schema) => z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

const logsQuery = z.object({
  // Event types are UPPER_SNAKE_CASE words; anything else (quotes, spaces, SQL) -> 400.
  type: blank(z.string().regex(/^[A-Z_]{1,40}$/)),
  severity: blank(z.enum(['info', 'warning', 'critical'])),
  userId: blank(z.coerce.number().int().positive()),
  // Calendar dates YYYY-MM-DD only.
  from: blank(z.iso.date()),
  to: blank(z.iso.date()),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

router.get('/', validate({ query: logsQuery }), (req, res, next) => {
  adminRepo.listLogs(req.query).then((r) => res.json(r)).catch(next);
});

module.exports = router;
