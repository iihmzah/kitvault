'use strict';

// /api/admin: everything here is admin-only (spec §7.1). The two guards are applied ONCE, to
// the whole router, so no admin endpoint can be added later and forgotten unprotected.

const express = require('express');
const { requireAuth, requireRole } = require('../../middleware/auth');

const router = express.Router();

// 1. Logged in and active (401 otherwise). 2. Role admin (403 + ACCESS_DENIED log otherwise,
// which feeds detector rule 4). The role is re-read from the DB on every request by requireAuth.
router.use(requireAuth, requireRole('admin'));

router.use('/products', require('./products'));
router.use('/users', require('./users'));
router.use('/logs', require('./logs'));
router.use('/outbox', require('./outbox'));
router.use('/dashboard', require('./dashboard'));

module.exports = router;
