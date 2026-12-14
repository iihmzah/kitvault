'use strict';

// Security event logger (spec §7.10): writes to the security_logs table, which is the
// audit trail (non-repudiation) and the input for the suspicious-activity detector.

const { pool } = require('../db/pool');
const detector = require('./detector');

// Keys whose VALUES must never reach the log, whatever the caller passes in.
// Logs are read by admins and often kept longer than the data itself, so a password,
// token, card number or session id written here would be a second place to steal it from.
const SENSITIVE_KEY =
  /pass(word)?|pwd|token|secret|api_?key|auth|cookie|session|^sid$|card|pan$|cvv|cvc|expiry|exp_?(month|year)/i;

// Card numbers (13-19 digits, optionally spaced/dashed) hidden in free text are masked too,
// so a careless "details: { note: req.body.something }" cannot leak a PAN (PCI DSS).
const PAN_IN_TEXT = /\b(?:\d[ -]?){12,18}\d\b/g;

const REDACTED = '[REDACTED]';

/** Deep-copies details, replacing sensitive values. */
function redact(value, depth = 0) {
  // Depth cap: a huge or circular object must not hang the logger.
  if (depth > 5) return REDACTED;
  if (typeof value === 'string') return value.replace(PAN_IN_TEXT, REDACTED);
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, v] of Object.entries(value)) {
      out[key] = SENSITIVE_KEY.test(key) ? REDACTED : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

/**
 * Records one security event, then hands it to the detector.
 * Never throws: a logging failure must not turn into a failed (or bypassed) request.
 */
async function logEvent({ type, severity = 'info', req = null, userId = undefined, adminId = null, details = {}, ip: ipOverride = null }) {
  // req.ip is the socket address: "trust proxy" is off, so a client cannot fake its IP
  // with an X-Forwarded-For header and hide from the logs or the per-IP detector rules.
  // ipOverride lets the detector record an alert against the attacking IP (no req there).
  const rawIp = ipOverride || (req && req.ip) || null;
  const ip = rawIp ? String(rawIp).slice(0, 45) : null;
  const userAgent = req && typeof req.get === 'function' ? (req.get('user-agent') || '').slice(0, 255) || null : null;
  // userId omitted -> the logged-in user (e.g. CSRF_REJECTED). userId: null -> deliberately nobody:
  // a failed login for an unknown email must not be filed under whoever is logged in on that
  // browser, or detector rule 1 would flag the wrong account.
  const uid = userId === undefined ? (req && req.session && req.session.userId) ?? null : userId;
  const safeDetails = redact(details || {});

  const evt = { type, severity, userId: uid, adminId, ip, userAgent, details: safeDetails };
  try {
    // Parameterised insert: logged values (user agent, paths) are attacker-controlled.
    await pool.execute(
      `INSERT INTO security_logs (event_type, severity, user_id, actor_admin_id, ip, user_agent, details)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [type, severity, uid, adminId, ip, userAgent, JSON.stringify(safeDetails)]
    );
  } catch (err) {
    // Only the event type and DB error message: never the details (they may contain user data).
    console.error(`[logger] could not write ${type} event: ${err.message}`);
    return;
  }
  await detector.onEvent(evt);
}

/**
 * ADMIN_ACTION audit entry (non-repudiation, spec §8 "Repudiation"): which admin did what to
 * which target, with the values before and after, so no admin can deny or hide a change.
 */
function logAdminAction(req, { action, target, before = null, after = null, userId = null }) {
  return logEvent({ type: 'ADMIN_ACTION', req, userId, adminId: req.user.id, details: { action, target, before, after } });
}

module.exports = { logEvent, logAdminAction, redact };
