'use strict';

// /api/profile: view/update own profile, change password (spec §7.1, §7.2, §7.3).
// The user is ALWAYS req.user from the session: there is no user id in any URL or body,
// so one user cannot read or edit another's profile (no IDOR surface at all).

const express = require('express');
const { z } = require('zod');
const { validate } = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const { markSessionStart } = require('../middleware/session');
const { getCsrfToken } = require('../security/csrf');
const { checkPasswordPolicy, hashPassword, verifyPassword } = require('../security/password');
const { logEvent } = require('../security/logger');
const { withTransaction } = require('../db/pool');
const { cleanText, phone, postal } = require('../utils/schemas');
const userRepo = require('../repositories/userRepo');

const router = express.Router();

const addressSchema = z.object({
  line1: cleanText(1, 200),
  city: cleanText(1, 100),
  country: cleanText(2, 64),
  postal,
});

// Only these three keys are read; email, role, is_active... are stripped by zod (mass assignment).
const profileBody = z.object({
  fullName: cleanText(1, 100),
  phone: phone.nullable().optional(),
  address: addressSchema.nullable().optional(),
});

// 128 = policy maximum; caps the work bcrypt is asked to do.
const passwordBody = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().max(1000),
});

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

function regenerateSession(req) {
  return new Promise((resolve, reject) => req.session.regenerate((err) => (err ? reject(err) : resolve())));
}

router.use(requireAuth);

router.get('/', wrap(async (req, res) => {
  res.json(await userRepo.getProfile(req.user.id));
}));

router.put('/', validate({ body: profileBody }), wrap(async (req, res) => {
  // Name, phone and address change together or not at all.
  await withTransaction((conn) => userRepo.updateProfile(conn, req.user.id, req.body));
  res.json(await userRepo.getProfile(req.user.id));
}));

router.post('/password', validate({ body: passwordBody }), wrap(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const userId = req.user.id;

  // Re-authentication: a stolen session cookie alone is not enough to take over the account
  // by changing its password - the attacker must also know the current one.
  if (!(await verifyPassword(currentPassword, await userRepo.getPasswordHash(userId)))) {
    await logEvent({ type: 'VALIDATION_REJECTED', severity: 'warning', req, userId, details: { path: '/api/profile/password', fields: ['currentPassword'] } });
    return res.status(400).json({ error: 'Validation failed', fields: { currentPassword: 'Current password is incorrect' } });
  }
  // Same server-side policy as registration (length, classes, email, common list).
  const policy = checkPasswordPolicy(newPassword, req.user.email);
  if (!policy.ok) {
    return res.status(400).json({ error: 'Validation failed', fields: { newPassword: policy.errors.join(' ') } });
  }
  if (newPassword === currentPassword) {
    return res.status(400).json({ error: 'Validation failed', fields: { newPassword: 'Choose a password different from the current one.' } });
  }

  // bcrypt cost 12 with a new random salt.
  await userRepo.setPasswordHash(userId, await hashPassword(newPassword));

  // New session id for this browser (privilege change -> regenerate, spec §7.3) ...
  await regenerateSession(req);
  req.session.userId = userId;
  // ... with a fresh start time for the 8-hour absolute limit (regenerate() starts empty).
  markSessionStart(req);
  // The old CSRF token died with the old session: issue a new one (like login).
  const csrfToken = getCsrfToken(req);
  // Save now so the new row exists before we delete "all other" rows for this user.
  await new Promise((resolve, reject) => req.session.save((err) => (err ? reject(err) : resolve())));
  // ... and every OTHER session of this user is destroyed (stolen cookies stop working).
  await userRepo.deleteOtherSessions(userId, req.sessionID);

  // Only the fact is logged, never either password.
  await logEvent({ type: 'PASSWORD_CHANGED', req, userId });
  return res.json({ csrfToken });
}));

module.exports = router;
