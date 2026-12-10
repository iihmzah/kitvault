'use strict';

// Suspicious-activity detector (spec §7.10).
// Every security log event is passed to onEvent(); each rule decides whether the event
// (plus recent history in security_logs) is suspicious and, if so, flags the account and
// writes a critical SUSPICIOUS_FLAGGED event that the admin dashboard shows as an alert.
// Rules: 1-2 logins, 3 payments, 4 admin probing.

const { pool } = require('../db/pool');

// Both login rules look at a 15-minute window (spec §7.10).
const WINDOW_MINUTES = 15;
const FAILED_LOGINS_THRESHOLD = 5;
const STUFFING_ACCOUNTS_THRESHOLD = 5;
// Rule 3: declined payments, 10-minute window (spec §7.10).
const DECLINES_WINDOW_MINUTES = 10;
const DECLINES_THRESHOLD = 3;
// Rule 4: denied admin requests, 10-minute window (spec §7.10).
const PROBING_WINDOW_MINUTES = 10;
const PROBING_THRESHOLD = 3;

// Only real guessing failures count. A locked, deactivated or unverified account answering
// a CORRECT password is not brute force, and must not get a legitimate user flagged.
const GUESS_REASONS = "JSON_UNQUOTE(JSON_EXTRACT(details, '$.reason')) IN ('bad_password', 'unknown_email')";

// logger.js requires this module, so require it lazily (at call time) to avoid a cycle.
const logEvent = (evt) => require('./logger').logEvent(evt);

// Rules run per event, and requests run concurrently. Events for the same key (one user,
// one IP) are processed one after another, so two simultaneous failures cannot both see
// "not flagged yet" and raise the alert twice. (Single process, like the rate limiter.)
const queues = new Map();
function serialized(key, fn) {
  const run = (queues.get(key) || Promise.resolve()).then(fn);
  const tail = run.catch(() => {});
  queues.set(key, tail);
  // Forget the key once its queue is empty, so the map does not grow forever.
  tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  return run;
}

/**
 * True if this rule already raised an alert for the same target within the window, i.e. we
 * are still in the same burst. Prevents flagging/alerting twice for one attack.
 */
async function alreadyAlerted(rule, column, value, windowMinutes = WINDOW_MINUTES) {
  // column is one of two fixed names chosen in this file, never user input.
  const [rows] = await pool.execute(
    `SELECT 1 FROM security_logs
      WHERE event_type = 'SUSPICIOUS_FLAGGED' AND ${column} = ?
        AND JSON_UNQUOTE(JSON_EXTRACT(details, '$.rule')) = ?
        AND created_at >= NOW() - INTERVAL ? MINUTE
      LIMIT 1`,
    [value, rule, windowMinutes]
  );
  return rows.length > 0;
}

/** Marks accounts as flagged. A flag that is already set keeps its first reason; every alert is in the logs. */
async function flagUsers(ids, reason) {
  for (const id of ids) {
    await pool.execute('UPDATE users SET is_flagged = 1, flag_reason = ? WHERE id = ? AND is_flagged = 0', [reason, id]);
  }
}

/** Rule 1: >= 5 failed logins for one account within 15 min -> flag that account (brute force). */
async function failedLoginsRule(evt) {
  if (evt.type !== 'LOGIN_FAILED' || !evt.userId) return;
  await serialized(`failed_logins:${evt.userId}`, async () => {
    const [[{ failures }]] = await pool.execute(
      `SELECT COUNT(*) AS failures FROM security_logs
        WHERE event_type = 'LOGIN_FAILED' AND user_id = ? AND ${GUESS_REASONS}
          AND created_at >= NOW() - INTERVAL ? MINUTE`,
      [evt.userId, WINDOW_MINUTES]
    );
    if (failures < FAILED_LOGINS_THRESHOLD) return;
    // Same burst already reported: do not flag the same user again.
    if (await alreadyAlerted('failed_logins', 'user_id', evt.userId)) return;

    await flagUsers([evt.userId], `${failures} failed logins within ${WINDOW_MINUTES} minutes`);
    await logEvent({
      type: 'SUSPICIOUS_FLAGGED',
      severity: 'critical',
      userId: evt.userId,
      ip: evt.ip,
      details: { rule: 'failed_logins', failures, windowMinutes: WINDOW_MINUTES },
    });
  });
}

/**
 * Rule 2: failed logins for >= 5 DIFFERENT accounts from one IP within 15 min -> credential
 * stuffing (an attacker trying leaked email/password pairs). One alert per IP per burst; the
 * existing accounts that were targeted are flagged so the admin can warn or protect them.
 */
async function credentialStuffingRule(evt) {
  if (evt.type !== 'LOGIN_FAILED' || !evt.ip) return;
  await serialized(`credential_stuffing:${evt.ip}`, async () => {
    // Distinct attempted emails, so unknown emails (no user_id) count too.
    const [[{ accounts }]] = await pool.execute(
      `SELECT COUNT(DISTINCT JSON_UNQUOTE(JSON_EXTRACT(details, '$.email'))) AS accounts
         FROM security_logs
        WHERE event_type = 'LOGIN_FAILED' AND ip = ? AND ${GUESS_REASONS}
          AND created_at >= NOW() - INTERVAL ? MINUTE`,
      [evt.ip, WINDOW_MINUTES]
    );
    if (accounts < STUFFING_ACCOUNTS_THRESHOLD) return;
    // Same burst from this IP already reported: one alert, each user flagged at most once.
    if (await alreadyAlerted('credential_stuffing', 'ip', evt.ip)) return;

    const [targets] = await pool.execute(
      `SELECT DISTINCT user_id FROM security_logs
        WHERE event_type = 'LOGIN_FAILED' AND ip = ? AND user_id IS NOT NULL AND ${GUESS_REASONS}
          AND created_at >= NOW() - INTERVAL ? MINUTE`,
      [evt.ip, WINDOW_MINUTES]
    );
    const userIds = targets.map((t) => t.user_id);
    await flagUsers(userIds, `Targeted by credential stuffing from IP ${evt.ip}`);
    await logEvent({
      type: 'SUSPICIOUS_FLAGGED',
      severity: 'critical',
      ip: evt.ip,
      details: { rule: 'credential_stuffing', ip: evt.ip, accounts, userIds, windowMinutes: WINDOW_MINUTES },
    });
  });
}

/**
 * Rule 3: >= 3 declined payments by one user within 10 min -> flag the account. Many declines
 * in a row is the pattern of someone "testing" stolen card numbers (card testing).
 */
async function paymentDeclinesRule(evt) {
  if (evt.type !== 'PAYMENT_DECLINED' || !evt.userId) return;
  await serialized(`payment_declines:${evt.userId}`, async () => {
    const [[{ declines }]] = await pool.execute(
      `SELECT COUNT(*) AS declines FROM security_logs
        WHERE event_type = 'PAYMENT_DECLINED' AND user_id = ?
          AND created_at >= NOW() - INTERVAL ? MINUTE`,
      [evt.userId, DECLINES_WINDOW_MINUTES]
    );
    if (declines < DECLINES_THRESHOLD) return;
    // One alert per burst, not one per further decline.
    if (await alreadyAlerted('payment_declines', 'user_id', evt.userId, DECLINES_WINDOW_MINUTES)) return;

    await flagUsers([evt.userId], `${declines} declined payments within ${DECLINES_WINDOW_MINUTES} minutes`);
    await logEvent({
      type: 'SUSPICIOUS_FLAGGED',
      severity: 'critical',
      userId: evt.userId,
      ip: evt.ip,
      details: { rule: 'payment_declines', declines, windowMinutes: DECLINES_WINDOW_MINUTES },
    });
  });
}

/**
 * Rule 4: >= 3 ACCESS_DENIED for one (logged-in, non-admin) user within 10 min -> flag.
 * A normal user repeatedly calling admin URLs is probing for broken access control.
 */
async function adminProbingRule(evt) {
  if (evt.type !== 'ACCESS_DENIED' || !evt.userId) return;
  await serialized(`admin_probing:${evt.userId}`, async () => {
    const [[{ denials }]] = await pool.execute(
      `SELECT COUNT(*) AS denials FROM security_logs
        WHERE event_type = 'ACCESS_DENIED' AND user_id = ?
          AND created_at >= NOW() - INTERVAL ? MINUTE`,
      [evt.userId, PROBING_WINDOW_MINUTES]
    );
    if (denials < PROBING_THRESHOLD) return;
    if (await alreadyAlerted('admin_probing', 'user_id', evt.userId, PROBING_WINDOW_MINUTES)) return;

    await flagUsers([evt.userId], `${denials} denied admin requests within ${PROBING_WINDOW_MINUTES} minutes`);
    await logEvent({
      type: 'SUSPICIOUS_FLAGGED',
      severity: 'critical',
      userId: evt.userId,
      ip: evt.ip,
      details: { rule: 'admin_probing', denials, windowMinutes: PROBING_WINDOW_MINUTES },
    });
  });
}

/** @type {Array<(evt: object) => Promise<void>>} */
const rules = [failedLoginsRule, credentialStuffingRule, paymentDeclinesRule, adminProbingRule];

/**
 * Runs every rule on one event. A broken rule must never stop the others or the request,
 * because detection is a second line of defence: we log the failure and carry on.
 */
async function onEvent(evt) {
  for (const rule of rules) {
    try {
      await rule(evt);
    } catch (err) {
      console.error(`[detector] rule ${rule.name || '(anonymous)'} failed: ${err.message}`);
    }
  }
}

module.exports = { rules, onEvent };
