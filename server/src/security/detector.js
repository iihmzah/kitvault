'use strict';

// Suspicious-activity detector (spec §7.10).
// Every security log event is passed to onEvent(); each rule decides whether the event
// (plus recent history in security_logs) is suspicious and, if so, flags the account.
// The rules themselves are added in later tasks (login failures in Task 3, payments in
// Task 6, admin-route probing in Task 8).

/** @type {Array<(evt: object) => Promise<void>>} */
const rules = [];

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
