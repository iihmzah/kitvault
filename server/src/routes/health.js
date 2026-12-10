'use strict';

const express = require('express');
const { z } = require('zod');
const config = require('../config');
const { validate } = require('../middleware/validate');

const router = express.Router();

// Liveness check: reveals nothing about versions, DB or configuration.
router.get('/', (req, res) => {
  res.json({ status: 'ok' });
});

// Test-only route for exercising CSRF, body limits and validation. It is registered ONLY
// under NODE_ENV=test, so it does not exist in development or production.
if (config.env === 'test') {
  router.post('/echo', validate({ body: z.object({ message: z.string().max(1000) }) }), (req, res) => {
    res.json(req.body);
  });
}

module.exports = router;
