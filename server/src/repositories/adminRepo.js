'use strict';

// Read-only queries for the admin monitoring pages: security logs, mail outbox, dashboard.

const { pool } = require('../db/pool');

/**
 * Security logs with optional filters. Each filter adds a FIXED SQL fragment and its value
 * goes through "?" - the filter values are never part of the SQL text.
 */
async function listLogs({ type, severity, userId, from, to, page, limit }) {
  const clauses = [];
  const params = [];
  if (type) { clauses.push('l.event_type = ?'); params.push(type); }
  if (severity) { clauses.push('l.severity = ?'); params.push(severity); }
  if (userId) { clauses.push('l.user_id = ?'); params.push(userId); }
  // Dates are whole days (UTC): from 00:00 of "from" up to (not including) the day after "to".
  if (from) { clauses.push('l.created_at >= ?'); params.push(`${from} 00:00:00`); }
  if (to) { clauses.push('l.created_at < DATE_ADD(?, INTERVAL 1 DAY)'); params.push(to); }
  const where = clauses.length ? clauses.join(' AND ') : '1 = 1';

  const [[{ total }]] = await pool.execute(`SELECT COUNT(*) AS total FROM security_logs l WHERE ${where}`, params);
  const [rows] = await pool.execute(
    `SELECT l.*, u.email AS user_email FROM security_logs l LEFT JOIN users u ON u.id = l.user_id
      WHERE ${where} ORDER BY l.id DESC LIMIT ? OFFSET ?`,
    [...params, String(limit), String((page - 1) * limit)]
  );
  const count = Number(total);
  return {
    items: rows.map((r) => ({
      id: Number(r.id), type: r.event_type, severity: r.severity, userId: r.user_id, userEmail: r.user_email,
      adminId: r.actor_admin_id, ip: r.ip, userAgent: r.user_agent,
      details: r.details ? JSON.parse(r.details) : {}, createdAt: r.created_at,
    })),
    total: count,
    page,
    pages: Math.ceil(count / limit),
  };
}

async function listOutbox({ page, limit }) {
  const [[{ total }]] = await pool.execute('SELECT COUNT(*) AS total FROM mail_outbox');
  const [rows] = await pool.execute('SELECT * FROM mail_outbox ORDER BY id DESC LIMIT ? OFFSET ?', [String(limit), String((page - 1) * limit)]);
  const count = Number(total);
  return {
    items: rows.map((r) => ({ id: r.id, to: r.to_email, subject: r.subject, bodyHtml: r.body_html, createdAt: r.created_at })),
    total: count,
    page,
    pages: Math.ceil(count / limit),
  };
}

/** Counts for the dashboard; flaggedUsers + criticalEvents24h are the "alert" badges (§7.10). */
async function dashboard() {
  const [[r]] = await pool.execute(
    `SELECT (SELECT COUNT(*) FROM products WHERE is_active = 1) AS products,
            (SELECT COUNT(*) FROM users) AS users,
            (SELECT COUNT(*) FROM orders) AS orders,
            (SELECT COUNT(*) FROM users WHERE is_flagged = 1) AS flagged_users,
            (SELECT COUNT(*) FROM security_logs WHERE severity = 'critical' AND created_at >= NOW() - INTERVAL 24 HOUR) AS critical_24h`
  );
  return {
    products: Number(r.products),
    users: Number(r.users),
    orders: Number(r.orders),
    flaggedUsers: Number(r.flagged_users),
    criticalEvents24h: Number(r.critical_24h),
  };
}

module.exports = { listLogs, listOutbox, dashboard };
