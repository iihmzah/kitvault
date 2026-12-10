'use strict';

// /api/auth: register, verify email, login, logout, current user (spec §7.2, §7.3, §7.7).
// All POSTs here are behind csrfProtect (mounted in app.js), including login and logout.

const express = require('express');
const { z } = require('zod');
const { validate } = require('../middleware/validate');
const { loginLimiter, registerLimiter } = require('../middleware/rateLimits');
const { requireAuth } = require('../middleware/auth');
const { markSessionStart, COOKIE_NAME } = require('../middleware/session');
const { getCsrfToken } = require('../security/csrf');
const { checkPasswordPolicy } = require('../security/password');
const { logEvent } = require('../security/logger');
const authService = require('../services/authService');
const userRepo = require('../repositories/userRepo');

const router = express.Router();

// One message for "no such email" AND "wrong password", so attackers cannot use the login
// form to find out which emails have accounts (account enumeration).
const INVALID_LOGIN = 'Invalid email or password';
// Same answer for new and already-registered emails (no enumeration through sign-up).
const REGISTER_MESSAGE = 'Thanks! If this email can be registered, a verification link has been sent to it.';

// Emails are trimmed and lower-cased so "A@x.test" and "a@x.test" are the same account,
// then must be a valid address: SQL fragments such as "' OR 1=1 --" are rejected here (400).
const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

// Names: control characters stripped (spec §7.5), then 1-100 characters.
const nameSchema = z
  .string()
  .max(300)
  .transform((s) => s.replace(/\p{Cc}/gu, '').trim())
  .pipe(z.string().min(1).max(100));

// zod objects drop unknown keys, so "role": "admin" in the body never reaches the handler.
const registerBody = z.object({ email: emailSchema, password: z.string().max(1000), fullName: nameSchema });
// 128 = the policy maximum: longer input cannot be a valid password, and capping it keeps
// attackers from sending megabyte "passwords" to the hash function.
const loginBody = z.object({ email: emailSchema, password: z.string().min(1).max(128) });
// Exactly 43 base64url characters = the 32-byte token we issue; anything else is rejected unread.
const verifyQuery = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });

/** Wraps an async handler so a rejected promise reaches the error handler (no hung request). */
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

/** req.session.regenerate as a promise. */
function regenerateSession(req) {
  return new Promise((resolve, reject) => req.session.regenerate((err) => (err ? reject(err) : resolve())));
}

// POST /api/auth/register
router.post(
  '/register',
  // Rate limit first, so even rejected sign-ups count towards the 5 / hour / IP limit.
  registerLimiter,
  validate({ body: registerBody }),
  wrap(async (req, res) => {
    const { email, password, fullName } = req.body;

    // The server is the authority on password strength (the UI meter is only a hint).
    const policy = checkPasswordPolicy(password, email);
    if (!policy.ok) {
      // Field NAME only in the log - never the password itself.
      await logEvent({
        type: 'VALIDATION_REJECTED',
        req,
        details: { method: req.method, path: '/api/auth/register', fields: ['password'] },
      });
      return res.status(400).json({ error: 'Validation failed', fields: { password: policy.errors.join(' ') } });
    }

    await authService.register({ email, password, fullName });
    // Identical 201 whether the account was created or already existed (no enumeration).
    return res.status(201).json({ message: REGISTER_MESSAGE });
  })
);

// GET /api/auth/verify?token=...
// A GET that changes state is acceptable here because the unguessable token in the link is
// itself the proof of intent: a cross-site request cannot know it.
router.get(
  '/verify',
  validate({ query: verifyQuery }),
  wrap(async (req, res) => {
    const userId = await authService.verifyEmail(req.query.token);
    // Unknown, expired and already-used tokens get one message: nothing to probe.
    if (!userId) return res.status(400).json({ error: 'Invalid or expired verification link' });
    return res.json({ message: 'Email verified. You can now log in.' });
  })
);

// POST /api/auth/login
router.post(
  '/login',
  // 5 attempts / 15 min per IP + email; runs before validation so junk requests count too.
  loginLimiter,
  validate({ body: loginBody }),
  wrap(async (req, res) => {
    const { email, password } = req.body;
    const { outcome, reason, user, lockedNow } = await authService.login({ email, password, ip: req.ip });
    const userId = user ? user.id : null;

    if (outcome === 'invalid') {
      // reason ('unknown_email' / 'bad_password') is for the logs and detector only; the
      // email lets detector rule 2 count distinct targeted accounts. Never the password.
      await logEvent({ type: 'LOGIN_FAILED', severity: 'warning', req, userId, details: { email, reason } });
      if (lockedNow) {
        await logEvent({
          type: 'ACCOUNT_LOCKED',
          severity: 'warning',
          req,
          userId,
          details: { minutes: userRepo.LOCK_MINUTES, failures: userRepo.MAX_FAILED_LOGINS },
        });
      }
      return res.status(401).json({ error: INVALID_LOGIN });
    }
    if (outcome === 'locked') {
      await logEvent({ type: 'LOGIN_FAILED', severity: 'warning', req, userId, details: { email, reason: 'locked' } });
      // 423 Locked, even for the correct password, until locked_until passes.
      return res.status(423).json({ error: 'Account temporarily locked' });
    }
    if (outcome === 'inactive') {
      await logEvent({ type: 'LOGIN_FAILED', req, userId, details: { email, reason: 'inactive' } });
      return res.status(403).json({ error: 'This account has been deactivated' });
    }
    if (outcome === 'unverified') {
      await logEvent({ type: 'LOGIN_FAILED', req, userId, details: { email, reason: 'unverified' } });
      return res.status(403).json({ error: 'Please verify your email' });
    }

    // Session fixation defence: a NEW session id is issued at login and the old session row
    // is deleted, so an id an attacker planted in the victim's browser becomes worthless.
    await regenerateSession(req);
    req.session.userId = user.id;
    // regenerate() starts an empty session: stamp its start time again, otherwise the
    // 8-hour absolute lifetime check (which fails closed) would end it on the next request.
    markSessionStart(req);
    // The old CSRF token died with the old session; issue a fresh one bound to this session.
    const csrfToken = getCsrfToken(req);

    await logEvent({ type: 'LOGIN_SUCCESS', req, userId: user.id });
    return res.json({
      user: { id: user.id, email: user.email, fullName: user.full_name, role: user.role },
      csrfToken,
    });
  })
);

// POST /api/auth/logout
router.post(
  '/logout',
  wrap(async (req, res, next) => {
    const userId = req.session.userId;
    if (userId) await logEvent({ type: 'LOGOUT', req, userId });
    // destroy() deletes the server-side row, so the cookie is useless even if it was copied.
    req.session.destroy((err) => {
      if (err) return next(err);
      // Also tell the browser to drop the cookie (same attributes as when it was set).
      res.clearCookie(COOKIE_NAME, { path: '/', httpOnly: true, secure: true, sameSite: 'strict' });
      return res.status(204).end();
    });
  })
);

// GET /api/auth/me - who is logged in (401 for guests). requireAuth re-checks is_active.
router.get(
  '/me',
  requireAuth,
  wrap(async (req, res) => {
    const user = await userRepo.findPublicById(req.user.id);
    return res.json({ user });
  })
);

module.exports = router;
