'use strict';

// /api/admin/dashboard: counts, including the alert badges (flagged users, critical events).

const express = require('express');
const adminRepo = require('../../repositories/adminRepo');

const router = express.Router();

router.get('/', (req, res, next) => {
  adminRepo.dashboard().then((r) => res.json(r)).catch(next);
});

module.exports = router;
