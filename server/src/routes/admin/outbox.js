'use strict';

// /api/admin/outbox: the development mail outbox (verification links, order confirmations).

const express = require('express');
const { z } = require('zod');
const { validate } = require('../../middleware/validate');
const adminRepo = require('../../repositories/adminRepo');

const router = express.Router();
const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

// bodyHtml is returned as a string; the admin UI must show it as TEXT (no dangerouslySetInnerHTML).
router.get('/', validate({ query: pageQuery }), (req, res, next) => {
  adminRepo.listOutbox(req.query).then((r) => res.json(r)).catch(next);
});

module.exports = router;
