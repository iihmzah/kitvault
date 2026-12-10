'use strict';

// Development mailer (spec §5, §13): instead of sending real email, every message is
// stored in the mail_outbox table, which the admin can read. Swapping in a real SMTP
// transport (nodemailer) later only changes this file.

const { pool } = require('../db/pool');

/** Escapes text for safe insertion into an HTML email (a user's name must not inject markup). */
function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** send({ to, subject, html }) - stores the message in the outbox. */
async function send({ to, subject, html }) {
  // Parameterised insert: recipient and content come from user input.
  await pool.execute('INSERT INTO mail_outbox (to_email, subject, body_html) VALUES (?, ?, ?)', [to, subject, html]);
}

module.exports = { send, escapeHtml };
